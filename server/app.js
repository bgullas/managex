/* ManAgeX application server.
   Serves the two web apps, keeps accounts and each property's data in PostgreSQL, and runs
   the PayNow sandbox. Plain Node http + pg, no framework.

   Every property keeps its working data as one JSON document with a version number. A save
   must quote the version it was read at; a stale save is refused (409) so that two people
   cannot silently overwrite each other. What a signed-in person may read or change in that
   document is decided here, in filterStateFor() and mergeStateFrom(), never in the browser. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const mockBank = require('../shared/mockBank');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 8080);
const SESSION_DAYS = 14;
const MAX_BODY = 12 * 1024 * 1024;
const DEMO_BASE_DATE = '2025-06-24';

require(path.join(ROOT, 'assets', 'strata-core.js'));
require(path.join(ROOT, 'assets', 'app-state.js'));
const seed = globalThis.MX.seed;
const Strata = globalThis.MXStrata;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === '0' ? false : (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || '') ? false : { rejectUnauthorized: false }),
  max: 5,
});
const q = (text, params) => pool.query(text, params);

/* ───────────────────────── schema and first-run data ───────────────────────── */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS ma_companies (
  id text PRIMARY KEY, name text NOT NULL, contact_email text NOT NULL DEFAULT '', logo text,
  modules jsonb NOT NULL DEFAULT '{"residents":true,"operations":true,"governance":true,"finance":true}',
  status text NOT NULL DEFAULT 'Active', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS properties (
  id text PRIMARY KEY, ma_id text NOT NULL REFERENCES ma_companies(id), name text NOT NULL,
  address text NOT NULL DEFAULT '', units int NOT NULL DEFAULT 0, logo text,
  status text NOT NULL DEFAULT 'Active', state jsonb NOT NULL, version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY, username text NOT NULL, username_lc text NOT NULL UNIQUE, display_name text NOT NULL DEFAULT '',
  role text NOT NULL, ma_id text REFERENCES ma_companies(id), property_id text REFERENCES properties(id), unit text,
  pw_hash text NOT NULL, must_change boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true,
  failed int NOT NULL DEFAULT 0, locked_until timestamptz, created_by int, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id text, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL, actor_role text NOT NULL,
  ma_id text, property_id text, action text NOT NULL, detail text NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS payment_intents (
  id uuid PRIMARY KEY, property_id text NOT NULL, unit text NOT NULL, period text NOT NULL, amount numeric NOT NULL,
  reference text NOT NULL, qr_payload text NOT NULL, transaction_id text NOT NULL UNIQUE, status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz, expires_at timestamptz NOT NULL);
`;

function todayISO() {
  // Singapore date, whatever the server's own clock zone is.
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

function emptyState() {
  const s = seed();
  delete s.platform;
  for (const k of Object.keys(s)) if (Array.isArray(s[k])) s[k] = [];
  s.feeRecords = {};
  s.governance = { lastAGMDate: todayISO() };
  s.ledger = { ...Strata.DEFAULT_LEDGER };
  s.buildingProfile = {};
  s.depositRules = { renovation: 0, moving: 0, facilities: {} };
  s.privacy = { ...Strata.DEFAULT_PRIVACY };
  s.slaHours = { ...Strata.DEFAULT_SLA };
  s.einvoice = { legalName: '', uen: '', gstRegNo: '', street: '', postal: '', peppolId: '' };
  s.paynow = { mode: 'generated', uen: '', refPrefix: 'MX', uploadedQrDataUrl: null, uploadedQrName: null };
  return s;
}

/* The sample property's dates were written around 24 Jun 2025. Move them so the sample
   looks current on the day the server is first started. */
function demoState() {
  const s = seed();
  delete s.platform;
  const shiftDays = Math.round((Date.parse(todayISO()) - Date.parse(DEMO_BASE_DATE)) / 86400000);
  const walk = (v) => {
    if (typeof v === 'string') {
      const m = /^(\d{4}-\d{2}-\d{2})(T.*)?$/.exec(v);
      if (!m) return v;
      return new Date(Date.parse(m[1]) + shiftDays * 86400000).toISOString().slice(0, 10) + (m[2] || '');
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = walk(v[k]); return v; }
    return v;
  };
  walk(s);
  // The sample budget is for the financial year we are in now.
  for (const b of s.budgets) b.fyStart = Strata.fyOf(todayISO(), 1).start;
  // Quarter names follow the moved dates.
  for (const inv of s.levyInvoices) { inv.period = Strata.quarterLabel(inv.issued); inv.no = `LV-${inv.period.replace(' ', '-')}-${inv.unit.replace(/[^0-9]/g, '')}`; }
  return s;
}

async function migrate() {
  await q(SCHEMA);
  await q(door.SCHEMA);
  const admins = await q(`SELECT 1 FROM users WHERE role = 'super_admin' LIMIT 1`);
  if (!admins.rowCount) {
    const pw = process.env.MX_ADMIN_PASSWORD;
    if (!pw) throw new Error('No super admin exists and MX_ADMIN_PASSWORD is not set');
    await q(`INSERT INTO users (username, username_lc, display_name, role, pw_hash, must_change) VALUES ($1,$2,$3,'super_admin',$4,true)`,
      ['blugraph', 'blugraph', 'BluGraph', await hashPassword(pw)]);
    console.log('Created the first super admin "blugraph" (password must be changed at first sign-in).');
  }
  // An early build spelt the first sign-in name "bluegraph".
  await q(`UPDATE users SET username = 'blugraph', username_lc = 'blugraph' WHERE username_lc = 'bluegraph' AND role = 'super_admin'
           AND NOT EXISTS (SELECT 1 FROM users WHERE username_lc = 'blugraph')`);
  const mas = await q(`SELECT 1 FROM ma_companies LIMIT 1`);
  if (!mas.rowCount) {
    await q(`INSERT INTO ma_companies (id, name, contact_email) VALUES ('ma-demo','Frontline Property Management (sample)','admin@frontline-pm.sg')`);
    await q(`INSERT INTO properties (id, ma_id, name, address, units, state) VALUES ('prop-riviera','ma-demo','Riviera Gardens','Bishan, SG',312,$1)`,
      [JSON.stringify(demoState())]);
    console.log('Loaded the sample managing agent and property.');
  }
  // When a release adds a new kind of record, give the sample property its sample data for it.
  const sample = await q(`SELECT state FROM properties WHERE id = 'prop-riviera'`);
  if (sample.rowCount) {
    const cur = sample.rows[0].state, demo = demoState();
    let changed = false;
    for (const k of Object.keys(demo)) if (!(k in cur)) { cur[k] = demo[k]; changed = true; }
    for (const u of cur.units || []) {
      const d = demo.units.find(x => x.unit === u.unit);
      if (d && u.shareValue === undefined) { u.shareValue = d.shareValue; changed = true; }
      if (d && d.giro && u.giro === undefined) { u.giro = true; changed = true; }
      if (d && d.block && u.block === undefined) { u.block = d.block; changed = true; }
    }
    for (const e of cur.fundExpenses || []) {
      const d = demo.fundExpenses.find(x => x.id === e.id);
      if (d && e.category === undefined) { e.category = d.category; changed = true; }
    }
    if (changed) await q(`UPDATE properties SET state = $1, version = version + 1 WHERE id = 'prop-riviera'`, [JSON.stringify(cur)]);
  }
}

/* ───────────────────────── passwords and sessions ───────────────────────── */
function hashPassword(pw) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(pw, salt, 64, (err, key) => err ? reject(err) : resolve(`scrypt$${salt.toString('hex')}$${key.toString('hex')}`));
  });
}
function checkPassword(pw, stored) {
  return new Promise((resolve) => {
    const [alg, saltHex, keyHex] = String(stored).split('$');
    if (alg !== 'scrypt') return resolve(false);
    crypto.scrypt(pw, Buffer.from(saltHex, 'hex'), 64, (err, key) => {
      if (err) return resolve(false);
      const want = Buffer.from(keyHex, 'hex');
      resolve(key.length === want.length && crypto.timingSafeEqual(key, want));
    });
  });
}
function oneTimePassword() {
  // No look-alike characters, easy to read out over the phone.
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(10), b => alphabet[b % alphabet.length]).join('').replace(/(.{5})/, '$1-');
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function cookieHeader(req, token, maxAgeSec) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `mx_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

async function loadSession(req) {
  const token = parseCookies(req).mx_sid;
  if (!token) return null;
  const r = await q(
    `SELECT s.token_hash, s.property_id AS session_property, u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(token)]);
  if (!r.rowCount) return null;
  const u = r.rows[0];
  if (u.role !== 'super_admin') {
    // A suspended managing agent locks out everyone under it, down to residents.
    const ma = await q(`SELECT status FROM ma_companies WHERE id = $1`, [await maIdOf(u)]);
    if (!ma.rowCount || ma.rows[0].status !== 'Active') return null;
  }
  return u;
}

/* The MA company a person belongs to: directly for MA admins, through the property for
   everyone below them. */
async function maIdOf(user) {
  if (user.ma_id) return user.ma_id;
  if (!user.property_id) return null;
  const r = await q(`SELECT ma_id FROM properties WHERE id = $1`, [user.property_id]);
  return r.rowCount ? r.rows[0].ma_id : null;
}

async function currentPropertyId(user) {
  if (user.role === 'super_admin') return null;
  if (user.role !== 'ma_admin') return user.property_id;
  if (user.session_property) {
    const ok = await q(`SELECT 1 FROM properties WHERE id = $1 AND ma_id = $2`, [user.session_property, user.ma_id]);
    if (ok.rowCount) return user.session_property;
  }
  const first = await q(`SELECT id FROM properties WHERE ma_id = $1 ORDER BY created_at LIMIT 1`, [user.ma_id]);
  return first.rowCount ? first.rows[0].id : null;
}

/* ───────────────────────── what each role may read and change ───────────────────────── */
const SECURITY_READ = ['units', 'vehicles', 'guests', 'accessLog', 'parcels', 'contractorSchedule', 'facilities', 'bookings', 'announcements', 'events', 'incidents', 'patrolPoints', 'patrolRounds', 'privacy'];
const SECURITY_WRITE = ['guests', 'accessLog', 'parcels', 'incidents', 'patrolRounds'];
const RESIDENT_OWN = ['guests', 'vehicles', 'payments', 'parcels', 'renovationRequests', 'feedback', 'maintenanceTickets', 'accessLog', 'levyInvoices', 'receipts', 'deposits', 'moveRequests', 'householdMembers'];
const RESIDENT_SHARED = ['facilities', 'announcements', 'documents', 'paynow', 'councilMembers', 'ledger', 'events', 'depositRules'];
const VOTE_CHOICES = ['for', 'against', 'abstain'];
const RESIDENT_WRITE = ['guests', 'vehicles', 'bookings', 'renovationRequests', 'feedback', 'maintenanceTickets', 'moveRequests', 'householdMembers'];
// Collections where the office, not the resident, decides the status.
const OFFICE_DECIDES = { vehicles: 'Under review', renovationRequests: 'Pending review', moveRequests: 'Pending review', householdMembers: 'Pending review', feedback: 'Open', maintenanceTickets: 'Open' };

const itemKey = (x) => x && (x.id || x.plate || x.qrId);

function filterStateFor(user, master) {
  if (user.role === 'ma_admin' || user.role === 'property_manager') return master;
  const out = emptyState();
  if (user.role === 'security') {
    for (const k of SECURITY_READ) out[k] = master[k] || [];
    out.blocks = master.blocks || [];
    out.units = (master.units || []).map(u => ({ unit: u.unit, block: u.block, owner: u.owner, phone: u.phone, occType: u.occType, residents: u.residents, residentsNote: u.residentsNote }));
    out.renovationRequests = (master.renovationRequests || []).filter(r => r.status === 'Approved');
    out.moveRequests = (master.moveRequests || []).filter(r => r.status === 'Approved');
    return out;
  }
  // resident
  const unit = user.unit;
  out.units = (master.units || []).filter(u => u.unit === unit);
  for (const k of RESIDENT_OWN) out[k] = (master[k] || []).filter(x => x.unit === unit);
  for (const k of RESIDENT_SHARED) out[k] = master[k] ?? out[k];
  // Notices addressed to another building or another unit are not sent.
  out.announcements = (master.announcements || []).filter(a => Strata.noticeFor(a, out.units[0]));
  out.blocks = master.blocks || [];
  out.feeRecords = master.feeRecords && master.feeRecords[unit] ? { [unit]: master.feeRecords[unit] } : {};
  // Other households' bookings are needed to show which slots are taken, but not whose they are.
  out.bookings = (master.bookings || []).map(b => b.unit === unit ? b : { ...b, unit: 'Another unit' });
  out.polls = (master.polls || []).map(p => ({ ...p, voters: {}, proxyVotes: [] }));
  // A resident sees each meeting and its motions, with only their own unit's attendance and vote.
  const own = (o) => (o && unit in o ? { [unit]: o[unit] } : {});
  out.meetings = (master.meetings || []).map(m => ({ ...m, attendance: own(m.attendance), motions: (m.motions || []).map(mo => ({ ...mo, votes: own(mo.votes) })) }));
  return out;
}

function mergeStateFrom(user, master, incoming) {
  if (user.role === 'ma_admin' || user.role === 'property_manager') {
    const next = { ...incoming };
    delete next.platform;
    return next;
  }
  const next = { ...master };
  if (user.role === 'security') {
    for (const k of SECURITY_WRITE) if (Array.isArray(incoming[k])) next[k] = incoming[k];
    return next;
  }
  const unit = user.unit;
  for (const k of RESIDENT_WRITE) {
    if (!Array.isArray(incoming[k])) continue;
    const existing = master[k] || [];
    const before = new Map(existing.filter(x => x.unit === unit).map(x => [itemKey(x), x]));
    const mine = incoming[k].filter(x => x && x.unit === unit).filter(x => k !== 'bookings' || before.has(itemKey(x)) || !Strata.facilityClosure(Strata.facilityFor(master, x.facility), x.date)).map(x => {
      if (!(k in OFFICE_DECIDES)) return x;
      const was = before.get(itemKey(x));
      return { ...x, status: was ? was.status : OFFICE_DECIDES[k] };
    });
    next[k] = existing.filter(x => x.unit !== unit).concat(mine);
  }
  // A vote from the phone counts only while voting is open and the unit is entitled to vote.
  if (Array.isArray(incoming.meetings)) {
    next.meetings = (master.meetings || []).map(m => {
      const inc = incoming.meetings.find(x => x && x.id === m.id);
      if (!inc || m.status !== 'Voting open' || !Strata.eligibleToVote(master, unit, m.date)) return m;
      return { ...m, motions: (m.motions || []).map(mo => {
        const choice = ((inc.motions || []).find(x => x && x.id === mo.id) || {}).votes;
        return choice && VOTE_CHOICES.includes(choice[unit]) ? { ...mo, votes: { ...mo.votes, [unit]: choice[unit] } } : mo;
      }) };
    });
  }
  return next;
}

/* Text typed by one person is shown to others. Characters that could turn it into page
   markup or script are swapped for look-alikes before anything is stored. */
const SWAP = { '<': '‹', '>': '›', '"': '”', "'": '’', '`': '’' };
function neutralise(v) {
  if (typeof v === 'string') return v.replace(/[<>"'`]/g, c => SWAP[c]);
  if (Array.isArray(v)) return v.map(neutralise);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[neutralise(k)] = neutralise(v[k]); return o; }
  return v;
}

/* ───────────────────────── platform view (MA companies and properties) ───────────────────────── */
async function platformFor(user, propertyId) {
  let mas, props;
  if (user.role === 'super_admin') {
    mas = (await q(`SELECT * FROM ma_companies ORDER BY created_at`)).rows;
    props = (await q(`SELECT id, ma_id, name, address, units, logo, status FROM properties ORDER BY created_at`)).rows;
  } else {
    const maId = await maIdOf(user);
    mas = (await q(`SELECT * FROM ma_companies WHERE id = $1`, [maId])).rows;
    props = user.role === 'ma_admin'
      ? (await q(`SELECT id, ma_id, name, address, units, logo, status FROM properties WHERE ma_id = $1 ORDER BY created_at`, [maId])).rows
      : (await q(`SELECT id, ma_id, name, address, units, logo, status FROM properties WHERE id = $1`, [user.property_id])).rows;
  }
  const properties = props.map(p => ({ id: p.id, maCompanyId: p.ma_id, name: p.name, address: p.address, units: p.units, logoDataUrl: p.logo, status: p.status }));
  const maCompanies = mas.map(m => ({
    id: m.id, name: m.name, contactEmail: m.contact_email, logoDataUrl: m.logo, status: m.status, modulesEnabled: m.modules,
    propertyIds: properties.filter(p => p.maCompanyId === m.id).map(p => p.id),
  }));
  return { maCompanies, properties, currentMACompanyId: maCompanies.length === 1 ? maCompanies[0].id : null, currentPropertyId: propertyId };
}

async function applyPlatformChanges(user, incoming) {
  if (!incoming || user.role === 'security' || user.role === 'resident') return;
  const current = await platformFor(user, null);
  const myMa = new Set(current.maCompanies.map(m => m.id));
  const myProps = new Set(current.properties.map(p => p.id));
  for (const m of incoming.maCompanies || []) {
    if (!myMa.has(m.id)) continue;
    if (user.role === 'super_admin') {
      const was = current.maCompanies.find(x => x.id === m.id), now = m.status === 'Suspended' ? 'Suspended' : 'Active';
      await q(`UPDATE ma_companies SET modules = $2, status = $3 WHERE id = $1`, [m.id, JSON.stringify(m.modulesEnabled || {}), now]);
      if (was.status !== now) await audit(user, now === 'Suspended' ? 'Suspended managing agent' : 'Reactivated managing agent', was.name, { maId: m.id, propertyId: null });
    } else if (user.role === 'ma_admin') {
      await q(`UPDATE ma_companies SET name = $2, contact_email = $3, logo = $4 WHERE id = $1`, [m.id, String(m.name || '').slice(0, 120) || 'Managing agent', String(m.contactEmail || '').slice(0, 200), m.logoDataUrl || null]);
    }
  }
  if (user.role === 'super_admin') return;
  for (const p of incoming.properties || []) {
    if (!myProps.has(p.id)) continue;
    await q(`UPDATE properties SET name = $2, address = $3, units = $4, logo = $5 WHERE id = $1`,
      [p.id, String(p.name || '').slice(0, 120) || 'Property', String(p.address || '').slice(0, 200), Math.max(0, Math.min(100000, Number(p.units) || 0)), p.logoDataUrl || null]);
  }
}

async function bootFor(user) {
  const propertyId = await currentPropertyId(user);
  let state = emptyState(), version = 0;
  if (propertyId) {
    const r = await q(`SELECT state, version FROM properties WHERE id = $1`, [propertyId]);
    if (r.rowCount) { state = filterStateFor(user, r.rows[0].state); version = Number(r.rows[0].version); }
  }
  const platform = await platformFor(user, propertyId);
  state = { ...emptyState(), ...state, platform };
  const rev = `${version}:${sha(JSON.stringify(platform)).slice(0, 12)}`;
  return {
    user: { id: user.id, username: user.username, displayName: user.display_name, role: user.role, unit: user.unit, mustChange: user.must_change },
    propertyId, version, rev, today: todayISO(), state,
  };
}

/* ───────────────────────── http helpers ───────────────────────── */
function send(res, status, body, headers) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(data);
}
function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('too_large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJSON(req) {
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('json_required'), { status: 415 });
  const raw = await readRaw(req);
  try { return JSON.parse(raw || '{}'); } catch (e) { throw Object.assign(new Error('invalid_json'), { status: 400 }); }
}
const bad = (status, error, message) => Object.assign(new Error(error), { status, public: message || error });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const PAGES = new Set(['/index.html', '/resident-app.html', '/login.html']);
function serveFile(res, rel) {
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: 'not_found' });
  const html = rel.endsWith('.html');
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': html ? 'no-store' : 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  });
  fs.createReadStream(file).pipe(res);
}

/* ───────────────────────── accounts ───────────────────────── */
const ROLE_RANK = { super_admin: 4, ma_admin: 3, property_manager: 2, security: 1, resident: 1 };
const ROLE_LABEL = { super_admin: 'Super admin', ma_admin: 'Managing agent admin', property_manager: 'Property manager', security: 'Security', resident: 'Resident' };

/* Can `actor` manage an account that sits at (maId, propertyId) with `role`? Each level
   manages the levels below it, inside its own company or property only. */
async function canManage(actor, role, maId, propertyId) {
  if (!(role in ROLE_RANK) || ROLE_RANK[actor.role] <= ROLE_RANK[role]) return false;
  if (actor.role === 'super_admin') return true;
  if (actor.role === 'ma_admin') {
    if (!propertyId) return false;
    const r = await q(`SELECT 1 FROM properties WHERE id = $1 AND ma_id = $2`, [propertyId, actor.ma_id]);
    return r.rowCount > 0;
  }
  if (actor.role === 'property_manager') return propertyId === actor.property_id;
  return false;
}

async function createUser(actor, { role, username, displayName, maId, propertyId, unit }) {
  username = String(username || '').trim();
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) throw bad(400, 'bad_username', 'Sign-in name must be 3 to 40 letters, numbers, dots, dashes or underscores.');
  if (role === 'ma_admin') { propertyId = null; unit = null; if (!maId) throw bad(400, 'ma_required', 'Choose the managing agent.'); }
  else { maId = null; if (!propertyId) throw bad(400, 'property_required', 'Choose the property.'); }
  if (role !== 'resident') unit = null;
  else if (!unit) throw bad(400, 'unit_required', 'Choose the unit.');
  if (!(await canManage(actor, role, maId, propertyId))) throw bad(403, 'forbidden', 'You cannot create this kind of account.');
  if (role === 'ma_admin' && !(await q(`SELECT 1 FROM ma_companies WHERE id = $1`, [maId])).rowCount) throw bad(404, 'no_such_ma', 'Managing agent not found.');
  const taken = await q(`SELECT 1 FROM users WHERE username_lc = $1`, [username.toLowerCase()]);
  if (taken.rowCount) throw bad(409, 'username_taken', 'That sign-in name is already used. Choose another.');
  const password = oneTimePassword();
  const r = await q(
    `INSERT INTO users (username, username_lc, display_name, role, ma_id, property_id, unit, pw_hash, must_change, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9) RETURNING id`,
    [username, username.toLowerCase(), neutralise(String(displayName || username).trim().slice(0, 80)), role, maId, propertyId, unit ? neutralise(String(unit).slice(0, 20)) : null, await hashPassword(password), actor.id]);
  return { id: r.rows[0].id, username, role, oneTimePassword: password };
}

async function listUsers(actor) {
  let rows;
  const cols = `u.id, u.username, u.display_name, u.role, u.ma_id, u.property_id, u.unit, u.active, u.must_change, u.created_at`;
  if (actor.role === 'super_admin') rows = (await q(`SELECT ${cols} FROM users u WHERE u.role <> 'super_admin' ORDER BY u.created_at`)).rows;
  else if (actor.role === 'ma_admin') rows = (await q(`SELECT ${cols} FROM users u JOIN properties p ON p.id = u.property_id WHERE p.ma_id = $1 ORDER BY u.created_at`, [actor.ma_id])).rows;
  else if (actor.role === 'property_manager') rows = (await q(`SELECT ${cols} FROM users u WHERE u.property_id = $1 AND u.role IN ('security','resident') ORDER BY u.created_at`, [actor.property_id])).rows;
  else rows = [];
  return rows.map(u => ({ id: u.id, username: u.username, displayName: u.display_name, role: u.role, roleLabel: ROLE_LABEL[u.role], maId: u.ma_id, propertyId: u.property_id, unit: u.unit, active: u.active, waitingFirstSignIn: u.must_change }));
}

async function manageableUser(actor, id) {
  const r = await q(`SELECT * FROM users WHERE id = $1`, [Number(id)]);
  if (!r.rowCount) throw bad(404, 'not_found', 'Account not found.');
  const u = r.rows[0];
  if (!(await canManage(actor, u.role, u.ma_id, u.property_id))) throw bad(403, 'forbidden', 'You cannot manage this account.');
  return u;
}

/* ───────────────────────── activity log and data retention ───────────────────────── */
async function audit(actor, action, detail, where) {
  try {
    const w = where || {};
    const maId = w.maId !== undefined ? w.maId : (actor.id ? await maIdOf(actor) : null);
    await q(`INSERT INTO audit_log (actor, actor_role, ma_id, property_id, action, detail) VALUES ($1,$2,$3,$4,$5,$6)`,
      [actor.username || 'system', actor.role || 'system', maId || null, w.propertyId !== undefined ? w.propertyId : (actor.property_id || null), action, String(detail || '').slice(0, 300)]);
  } catch (e) { console.error('audit', e.message); }
}
/* Visitor records past each property's retention period are removed once a day, whether
   or not anyone is using that property. */
async function retentionSweep() {
  const today = todayISO();
  const props = await q(`SELECT id FROM properties`);
  for (const { id } of props.rows) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query(`SELECT state, ma_id FROM properties WHERE id = $1 FOR UPDATE`, [id]);
      const s = r.rows[0].state, gone = Strata.purgeOld(s, today);
      if (gone > 0) {
        await c.query(`UPDATE properties SET state = $2, version = version + 1 WHERE id = $1`, [id, JSON.stringify(s)]);
        await c.query(`INSERT INTO audit_log (actor, actor_role, ma_id, property_id, action, detail) VALUES ('system','system',$1,$2,'Old visitor records removed',$3)`, [r.rows[0].ma_id, id, `${gone} record(s) past the retention period`]);
      }
      await c.query('COMMIT');
    } catch (e) { try { await c.query('ROLLBACK'); } catch (_) {} console.error('retention', id, e.message); } finally { c.release(); }
  }
}

/* ───────────────────────── PayNow sandbox ───────────────────────── */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const intentOut = (i) => ({ id: i.id, unit: i.unit, period: i.period, amount: Number(i.amount), reference: i.reference, qrPayload: i.qr_payload, status: i.status, paidAt: i.paid_at, expiresAt: i.expires_at });

async function recordPaidIntent(intent) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await c.query(`SELECT state, version FROM properties WHERE id = $1 FOR UPDATE`, [intent.property_id]);
    if (r.rowCount) {
      const s = r.rows[0].state;
      const now = new Date(Date.now() + 8 * 3600000);
      s.payments = s.payments || [];
      s.payments.unshift({ unit: intent.unit, date: `${now.getUTCDate()} ${MONTHS[now.getUTCMonth()]}`, period: intent.period, amount: Number(intent.amount), method: 'PayNow', ref: intent.reference });
      const unitRec = (s.units || []).find(x => x.unit === intent.unit);
      if (unitRec) unitRec.feeStatus = 'Paid';
      s.feeRecords = s.feeRecords || {};
      s.feeRecords[intent.unit] = s.feeRecords[intent.unit] || {};
      s.feeRecords[intent.unit][MONTHS[now.getUTCMonth()]] = 'paid';
      // Where contributions have been raised, the money goes against the oldest unpaid invoice first.
      if ((s.levyInvoices || []).some(i => i.unit === intent.unit)) {
        Strata.allocateReceipt(s, intent.unit, Number(intent.amount), { date: todayISO(), method: 'PayNow', ref: intent.reference }, (p) => p + '_' + crypto.randomBytes(4).toString('hex'));
      }
      await c.query(`UPDATE properties SET state = $2, version = version + 1 WHERE id = $1`, [intent.property_id, JSON.stringify(s)]);
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

const door = require('./door')({ q, pool, send, readJSON, bad, sha, crypto, todayISO, audit });

/* ───────────────────────── routes ───────────────────────── */
async function handleApi(req, res, pathname, url) {
  const m = req.method;

  if (pathname === '/api/v1/health' || pathname === '/healthz') {
    await q('SELECT 1');
    return send(res, 200, { ok: true, sandbox: true, time: new Date().toISOString() });
  }

  // Door stations sign in with their own key, not a person's session.
  if (await door.device(req, res, pathname, url)) return;

  if (pathname === '/api/login' && m === 'POST') {
    const body = await readJSON(req);
    const r = await q(`SELECT * FROM users WHERE username_lc = $1`, [String(body.username || '').trim().toLowerCase()]);
    const u = r.rows[0];
    const fail = () => send(res, 401, { error: 'bad_login', message: 'Wrong sign-in name or password.' });
    if (!u || !u.active) { await hashPassword('x'); return fail(); }
    if (u.locked_until && new Date(u.locked_until) > new Date()) return send(res, 429, { error: 'locked', message: 'Too many wrong passwords. Try again in 15 minutes.' });
    if (!(await checkPassword(String(body.password || ''), u.pw_hash))) {
      const f = await q(`UPDATE users SET failed = failed + 1, locked_until = CASE WHEN failed + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END WHERE id = $1 RETURNING failed`, [u.id]);
      if (f.rows[0].failed === 5) await audit(u, 'Sign-in locked', 'Five wrong passwords');
      return fail();
    }
    if (u.ma_id || u.property_id) {
      const maId = await maIdOf(u);
      const ma = await q(`SELECT status FROM ma_companies WHERE id = $1`, [maId]);
      if (!ma.rowCount || ma.rows[0].status !== 'Active') return send(res, 403, { error: 'suspended', message: 'This managing agent account is suspended. Contact BluGraph.' });
    }
    await q(`UPDATE users SET failed = 0, locked_until = NULL WHERE id = $1`, [u.id]);
    await q(`DELETE FROM sessions WHERE expires_at < now()`);
    const token = crypto.randomBytes(32).toString('hex');
    await q(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2, now() + ($3 || ' days')::interval)`, [sha(token), u.id, String(SESSION_DAYS)]);
    await audit(u, 'Signed in', '');
    return send(res, 200, { ok: true, role: u.role, mustChange: u.must_change, home: u.role === 'resident' ? '/resident-app.html' : '/index.html' },
      { 'Set-Cookie': cookieHeader(req, token, SESSION_DAYS * 86400) });
  }

  if (pathname === '/api/v1/webhooks/payment' && m === 'POST') {
    const raw = await readRaw(req);
    if (!mockBank.verifySignature(raw, req.headers['x-signature'])) return send(res, 401, { error: 'invalid_signature' });
    let body; try { body = JSON.parse(raw); } catch (e) { return send(res, 400, { error: 'invalid_json' }); }
    if (!body.transactionId) return send(res, 400, { error: 'transactionId required' });
    if (body.status !== 'paid') return send(res, 200, { ok: true, ignored: true });
    // Only the first delivery flips the row, so a repeated webhook cannot credit a unit twice.
    const r = await q(`UPDATE payment_intents SET status = 'paid', paid_at = now() WHERE transaction_id = $1 AND status = 'pending' RETURNING *`, [String(body.transactionId)]);
    if (!r.rowCount) {
      const known = await q(`SELECT 1 FROM payment_intents WHERE transaction_id = $1`, [String(body.transactionId)]);
      return known.rowCount ? send(res, 200, { ok: true, alreadyProcessed: true }) : send(res, 404, { error: 'unknown_transaction' });
    }
    await recordPaidIntent(r.rows[0]);
    return send(res, 200, { ok: true });
  }

  const user = await loadSession(req);
  if (!user) return send(res, 401, { error: 'signed_out', message: 'Please sign in again.' });

  if (pathname === '/api/logout' && m === 'POST') {
    await q(`DELETE FROM sessions WHERE token_hash = $1`, [user.token_hash]);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, '', 0) });
  }

  if (pathname === '/api/password' && m === 'POST') {
    const body = await readJSON(req);
    const next = String(body.newPassword || '');
    if (!(await checkPassword(String(body.currentPassword || ''), user.pw_hash))) throw bad(403, 'wrong_password', 'The current password is not right.');
    if (next.length < 10) throw bad(400, 'weak_password', 'Use at least 10 characters.');
    if (next === body.currentPassword) throw bad(400, 'same_password', 'Choose a password different from the current one.');
    await q(`UPDATE users SET pw_hash = $2, must_change = false WHERE id = $1`, [user.id, await hashPassword(next)]);
    await q(`DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, [user.id, user.token_hash]);
    await audit(user, 'Changed own password', '');
    return send(res, 200, { ok: true, home: user.role === 'resident' ? '/resident-app.html' : '/index.html' });
  }

  // Until the one-time password is replaced, nothing else is available.
  if (user.must_change) return send(res, 403, { error: 'must_change_password', message: 'Set your own password first.' });

  if (await door.user(req, res, pathname, url, user, await currentPropertyId(user))) return;

  if (pathname === '/api/state' && m === 'GET') {
    const boot = await bootFor(user);
    if (url.searchParams.get('rev') === boot.rev) return send(res, 200, { changed: false });
    return send(res, 200, { changed: true, boot });
  }

  if (pathname === '/api/state' && m === 'PUT') {
    const body = await readJSON(req);
    const incoming = neutralise(body.state || {});
    const propertyId = await currentPropertyId(user);
    if (propertyId) {
      if (body.propertyId !== propertyId) throw bad(409, 'wrong_property', 'This page is showing a different property. Reload it.');
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await c.query(`SELECT state, version FROM properties WHERE id = $1 FOR UPDATE`, [propertyId]);
        if (Number(r.rows[0].version) !== Number(body.version)) {
          await c.query('ROLLBACK');
          return send(res, 409, { error: 'stale', message: 'Someone else changed this property a moment ago.', boot: await bootFor(user) });
        }
        const next = mergeStateFrom(user, r.rows[0].state, incoming);
        Strata.purgeOld(next, todayISO());
        await c.query(`UPDATE properties SET state = $2, version = version + 1 WHERE id = $1`, [propertyId, JSON.stringify(next)]);
        await c.query('COMMIT');
      } catch (e) { try { await c.query('ROLLBACK'); } catch (_) {} throw e; } finally { c.release(); }
    }
    await applyPlatformChanges(user, incoming.platform);
    const boot = await bootFor(user);
    return send(res, 200, { ok: true, version: boot.version, rev: boot.rev });
  }

  if (pathname === '/api/session/property' && m === 'POST') {
    const body = await readJSON(req);
    if (user.role !== 'ma_admin') throw bad(403, 'forbidden', 'Only a managing agent admin can switch property.');
    const ok = await q(`SELECT 1 FROM properties WHERE id = $1 AND ma_id = $2`, [String(body.propertyId), user.ma_id]);
    if (!ok.rowCount) throw bad(404, 'not_found', 'Property not found.');
    await q(`UPDATE sessions SET property_id = $2 WHERE token_hash = $1`, [user.token_hash, String(body.propertyId)]);
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/ma' && m === 'POST') {
    if (user.role !== 'super_admin') throw bad(403, 'forbidden', 'Only BluGraph can add a managing agent.');
    const body = neutralise(await readJSON(req));
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name) throw bad(400, 'name_required', 'Enter the company name.');
    const id = 'ma-' + crypto.randomBytes(5).toString('hex');
    await q(`INSERT INTO ma_companies (id, name, contact_email) VALUES ($1,$2,$3)`, [id, name, String(body.contactEmail || '').trim().slice(0, 200)]);
    let account = null;
    try {
      account = await createUser(user, { role: 'ma_admin', username: body.adminUsername, displayName: body.adminName, maId: id });
    } catch (e) { await q(`DELETE FROM ma_companies WHERE id = $1`, [id]); throw e; }
    await audit(user, 'Added managing agent', `${name}; admin sign-in ${account.username}`, { maId: id, propertyId: null });
    return send(res, 201, { ok: true, id, account });
  }

  if (pathname === '/api/properties' && m === 'POST') {
    const body = neutralise(await readJSON(req));
    const maId = user.role === 'ma_admin' ? user.ma_id : (user.role === 'super_admin' ? String(body.maId || '') : null);
    if (!maId) throw bad(403, 'forbidden', 'Only a managing agent admin can add a property.');
    if (!(await q(`SELECT 1 FROM ma_companies WHERE id = $1`, [maId])).rowCount) throw bad(404, 'no_such_ma', 'Managing agent not found.');
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name) throw bad(400, 'name_required', 'Enter the property name.');
    const id = 'prop-' + crypto.randomBytes(5).toString('hex');
    await q(`INSERT INTO properties (id, ma_id, name, address, units, state) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, maId, name, String(body.address || '').trim().slice(0, 200), Math.max(0, Math.min(100000, Number(body.units) || 0)), JSON.stringify(emptyState())]);
    await audit(user, 'Added property', name, { maId, propertyId: id });
    return send(res, 201, { ok: true, id });
  }

  // Each property in a few numbers, for the managing agent's head office (and BluGraph).
  if (pathname === '/api/portfolio' && m === 'GET') {
    if (user.role !== 'ma_admin' && user.role !== 'super_admin') throw bad(403, 'forbidden', 'Only a managing agent admin can see the portfolio.');
    const r = user.role === 'ma_admin'
      ? await q(`SELECT id, ma_id, name, units, state FROM properties WHERE ma_id = $1 ORDER BY created_at`, [user.ma_id])
      : await q(`SELECT id, ma_id, name, units, state FROM properties ORDER BY created_at`);
    const today = todayISO();
    return send(res, 200, { today, properties: r.rows.map(p => ({ id: p.id, maCompanyId: p.ma_id, name: p.name, units: p.units, ...Strata.propertySummary(p.state, today) })) });
  }

  // Who signed in and who changed which accounts, for the level that is accountable for them.
  if (pathname === '/api/audit' && m === 'GET') {
    let r;
    if (user.role === 'super_admin') r = await q(`SELECT * FROM audit_log ORDER BY id DESC LIMIT 100`);
    else if (user.role === 'ma_admin') r = await q(`SELECT * FROM audit_log WHERE ma_id = $1 ORDER BY id DESC LIMIT 100`, [user.ma_id]);
    else if (user.role === 'property_manager') r = await q(`SELECT * FROM audit_log WHERE property_id = $1 ORDER BY id DESC LIMIT 100`, [user.property_id]);
    else throw bad(403, 'forbidden', 'Not available for this sign-in.');
    return send(res, 200, { entries: r.rows.map(e => ({ at: e.at, actor: e.actor, role: ROLE_LABEL[e.actor_role] || 'System', action: e.action, detail: e.detail })) });
  }

  if (pathname === '/api/users' && m === 'GET') return send(res, 200, { users: await listUsers(user) });

  if (pathname === '/api/users' && m === 'POST') {
    const body = await readJSON(req);
    if (user.role === 'property_manager') body.propertyId = user.property_id;
    if (body.role === 'resident') {
      const p = await q(`SELECT state FROM properties WHERE id = $1`, [String(body.propertyId || '')]);
      if (!p.rowCount || !(p.rows[0].state.units || []).some(u => u.unit === body.unit)) throw bad(400, 'no_such_unit', 'That unit is not in this property\'s unit list yet.');
    }
    const account = await createUser(user, body);
    const where = body.role === 'ma_admin' ? { maId: body.maId, propertyId: null } : { maId: (await q(`SELECT ma_id FROM properties WHERE id = $1`, [body.propertyId])).rows[0].ma_id, propertyId: body.propertyId };
    await audit(user, 'Created sign-in', `${account.username} (${ROLE_LABEL[account.role]}${body.unit && body.role === 'resident' ? ', ' + body.unit : ''})`, where);
    return send(res, 201, { ok: true, account });
  }

  let mm;
  if ((mm = /^\/api\/users\/(\d+)\/reset$/.exec(pathname)) && m === 'POST') {
    const target = await manageableUser(user, mm[1]);
    const password = oneTimePassword();
    await q(`UPDATE users SET pw_hash = $2, must_change = true, failed = 0, locked_until = NULL WHERE id = $1`, [target.id, await hashPassword(password)]);
    await q(`DELETE FROM sessions WHERE user_id = $1`, [target.id]);
    await audit(user, 'Gave a new one-time password', target.username, { maId: await maIdOf(target), propertyId: target.property_id });
    return send(res, 200, { ok: true, account: { id: target.id, username: target.username, role: target.role, oneTimePassword: password } });
  }
  if ((mm = /^\/api\/users\/(\d+)\/active$/.exec(pathname)) && m === 'POST') {
    const body = await readJSON(req);
    const target = await manageableUser(user, mm[1]);
    await q(`UPDATE users SET active = $2 WHERE id = $1`, [target.id, !!body.active]);
    if (!body.active) { await q(`DELETE FROM sessions WHERE user_id = $1`, [target.id]); await door.onUserDeactivated(target.id); }
    await audit(user, body.active ? 'Switched a sign-in on' : 'Switched a sign-in off', target.username, { maId: await maIdOf(target), propertyId: target.property_id });
    return send(res, 200, { ok: true });
  }

  // PayNow sandbox, for whoever is signed in to a property.
  if (pathname === '/api/v1/payments/intent' && m === 'POST') {
    const body = neutralise(await readJSON(req));
    const propertyId = await currentPropertyId(user);
    if (!propertyId) throw bad(400, 'no_property', 'Open a property first.');
    const unit = user.role === 'resident' ? user.unit : String(body.unit || '');
    const amount = Number(body.amount);
    if (!unit || !body.period || !(amount > 0)) throw bad(400, 'bad_request', 'unit, period and amount are required');
    const bank = mockBank.createDynamicQR({ uen: process.env.PAYNOW_UEN, amount, unit, period: body.period });
    const r = await q(
      `INSERT INTO payment_intents (id, property_id, unit, period, amount, reference, qr_payload, transaction_id, status, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9) RETURNING *`,
      [crypto.randomUUID(), propertyId, unit, String(body.period).slice(0, 40), amount, bank.reference, bank.qrPayload, bank.transactionId, bank.expiresAt]);
    return send(res, 201, intentOut(r.rows[0]));
  }
  const intentFor = async (id) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw bad(404, 'not_found');
    const propertyId = await currentPropertyId(user);
    const r = await q(`SELECT * FROM payment_intents WHERE id = $1 AND property_id = $2`, [id, propertyId]);
    if (!r.rowCount || (user.role === 'resident' && r.rows[0].unit !== user.unit)) throw bad(404, 'not_found');
    return r.rows[0];
  };
  if ((mm = /^\/api\/v1\/payments\/intent\/([^/]+)$/.exec(pathname)) && m === 'GET') return send(res, 200, intentOut(await intentFor(mm[1])));
  if ((mm = /^\/api\/v1\/sandbox\/simulate-payment\/([^/]+)$/.exec(pathname)) && m === 'POST') {
    const intent = await intentFor(mm[1]);
    if (intent.status === 'paid') return send(res, 200, { ok: true, alreadyPaid: true });
    // Goes through the real webhook door, signature and all, the way a bank's call would.
    const resp = await mockBank.simulateBankWebhookCall(
      { transactionId: intent.transaction_id, reference: intent.reference, unit: intent.unit, period: intent.period, amount: Number(intent.amount) },
      `http://127.0.0.1:${PORT}/api/v1/webhooks/payment`);
    return send(res, 200, { ok: true, webhookStatus: resp.status });
  }

  return send(res, 404, { error: 'not_found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch (e) { return send(res, 400, { error: 'bad_path' }); }
  try {
    if (pathname.startsWith('/api/') || pathname === '/healthz') return await handleApi(req, res, pathname, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method_not_allowed' });

    if (pathname === '/assets/boot.js') {
      const user = await loadSession(req);
      const boot = user && !user.must_change ? await bootFor(user) : null;
      const js = 'window.__MX_BOOT__ = ' + JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '') + ';';
      return send(res, 200, js, { 'Content-Type': 'text/javascript; charset=utf-8' });
    }
    if (pathname === '/') pathname = '/index.html';
    if (PAGES.has(pathname)) {
      const user = await loadSession(req);
      const go = (to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
      if (pathname === '/login.html') {
        if (user && !user.must_change) return go(user.role === 'resident' ? '/resident-app.html' : '/index.html');
        return serveFile(res, 'login.html');
      }
      if (!user || user.must_change) return go('/login.html');
      if (user.role === 'resident' && pathname !== '/resident-app.html') return go('/resident-app.html');
      if (user.role !== 'resident' && pathname !== '/index.html') return go('/index.html');
      return serveFile(res, pathname.slice(1));
    }
    if (pathname.startsWith('/assets/') && !pathname.includes('..')) return serveFile(res, pathname.slice(1));
    if (pathname === '/manifest.webmanifest' || pathname === '/sw.js') return serveFile(res, pathname.slice(1));
    // The door tablet's page. It carries no data until it presents a door station key.
    if (pathname === '/door.html') return serveFile(res, 'door.html');
    return send(res, 404, { error: 'not_found' });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(req.method, pathname, e);
    if (!res.headersSent) send(res, status, { error: status >= 500 ? 'server_error' : e.message, message: e.public || (status >= 500 ? 'Something went wrong on the server.' : e.message) });
  }
});

/* One-time set-up on a shared database server: with the server's master address in
   MX_BOOTSTRAP_URL, create this app's own login and database (named in DATABASE_URL) if
   they are missing. The app itself never uses the master login after that. */
async function bootstrapDatabase() {
  const target = new URL(process.env.DATABASE_URL);
  const user = decodeURIComponent(target.username), password = decodeURIComponent(target.password), db = target.pathname.slice(1);
  if (![user, password, db].every(v => /^[A-Za-z0-9_]+$/.test(v))) throw new Error('DATABASE_URL user, password and database must be plain letters, digits or underscores');
  const master = new Pool({ connectionString: process.env.MX_BOOTSTRAP_URL, ssl: { rejectUnauthorized: false }, max: 1 });
  try {
    const me = (await master.query('SELECT current_user AS u')).rows[0].u;
    if (!(await master.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user])).rowCount) await master.query(`CREATE ROLE "${user}" LOGIN PASSWORD '${password}'`);
    else await master.query(`ALTER ROLE "${user}" LOGIN PASSWORD '${password}'`);
    await master.query(`GRANT "${user}" TO "${me}"`);
    if (!(await master.query('SELECT 1 FROM pg_database WHERE datname = $1', [db])).rowCount) await master.query(`CREATE DATABASE "${db}" OWNER "${user}"`);
    console.log(`Database "${db}" and login "${user}" are ready.`);
  } finally { await master.end(); }
}

async function start() {
  if (process.env.MX_BOOTSTRAP_URL) await bootstrapDatabase();
  await migrate();
  await new Promise(resolve => server.listen(PORT, resolve));
  retentionSweep().catch(e => console.error(e));
  setInterval(() => retentionSweep().catch(e => console.error(e)), 24 * 3600000).unref();
  console.log(`ManAgeX server listening on ${PORT}`);
  return server;
}

module.exports = { start, server, pool, filterStateFor, mergeStateFrom, neutralise, emptyState, demoState, retentionSweep };
if (require.main === module) start().catch(e => { console.error(e); process.exit(1); });
