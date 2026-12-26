/* End-to-end check of the server against a throwaway local PostgreSQL.
   Run with: npm test */
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const EmbeddedPostgres = require('embedded-postgres').default || require('embedded-postgres');

const PG_PORT = 54329, PORT = 8791, BASE = `http://127.0.0.1:${PORT}`;

function client() {
  let cookie = '';
  return async function call(method, p, body, extraHeaders) {
    const res = await fetch(BASE + p, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders },
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    return { status: res.status, json, text, location: res.headers.get('location') };
  };
}
async function signIn(username, password, newPassword) {
  const c = client();
  let r = await c('POST', '/api/login', { username, password });
  assert.strictEqual(r.status, 200, `login ${username}: ${r.text}`);
  if (r.json.mustChange) {
    assert.strictEqual((await c('GET', '/api/state')).status, 403, 'one-time password must not open the app');
    r = await c('POST', '/api/password', { currentPassword: password, newPassword });
    assert.strictEqual(r.status, 200, r.text);
  }
  return c;
}
const state = async (c) => (await c('GET', '/api/state')).json.boot;
async function save(c, mutate) {
  const b = await state(c);
  mutate(b.state);
  return c('PUT', '/api/state', { propertyId: b.propertyId, version: b.version, state: b.state });
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'managex-pg-'));
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: PG_PORT, persistent: false, onLog: () => {}, onError: () => {} });
  await pg.initialise(); await pg.start(); await pg.createDatabase('managex');
  process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PG_PORT}/managex`;
  process.env.PORT = String(PORT);
  process.env.MX_ADMIN_PASSWORD = 'first-admin-password';
  process.env.WEBHOOK_SECRET = 'test-secret';
  const app = require('./app');
  let failed = false;
  try {
    await app.start();
    const anon = client();

    // Signed-out visitors get the sign-in page and no data.
    assert.strictEqual((await anon('GET', '/')).location, '/login.html');
    assert.strictEqual((await anon('GET', '/api/state')).status, 401);
    assert.strictEqual((await anon('GET', '/assets/boot.js')).text.trim(), 'window.__MX_BOOT__ = null;');
    assert.strictEqual((await anon('GET', '/server/app.js')).status, 404);
    assert.strictEqual((await anon('GET', '/assets/../server/app.js')).status, 404);
    assert.strictEqual((await anon('POST', '/api/login', { username: 'blugraph', password: 'wrong' })).status, 401);

    // Super admin: first sign-in forces a new password, then creates a managing agent.
    const sa = await signIn('blugraph', 'first-admin-password', 'super-admin-pass-1');
    let b = await state(sa);
    assert.strictEqual(b.user.role, 'super_admin');
    assert.strictEqual(b.state.platform.maCompanies.length, 1);
    let r = await sa('POST', '/api/ma', { name: 'Harbour <b>Estates</b>', contactEmail: 'a@h.sg', adminName: 'Ann Lim', adminUsername: 'harbour.admin' });
    assert.strictEqual(r.status, 201, r.text);
    const maId = r.json.id, maPw = r.json.account.oneTimePassword;
    assert.strictEqual((await sa('POST', '/api/ma', { name: 'X', adminUsername: 'Harbour.Admin' })).status, 409, 'sign-in names are unique whatever the capitals');
    assert.strictEqual((await state(sa)).state.platform.maCompanies.length, 2, 'failed add leaves no half-made company');
    r = await sa('POST', '/api/users', { role: 'ma_admin', maId: 'ma-demo', username: 'frontline.admin', displayName: 'Frank' });
    const frontPw = r.json.account.oneTimePassword;

    // Managing agent admin: sees only own company, adds a property and its manager.
    const ma = await signIn('harbour.admin', maPw, 'harbour-admin-pass');
    b = await state(ma);
    assert.deepStrictEqual(b.state.platform.maCompanies.map(m => m.id), [maId]);
    assert.ok(!b.state.platform.maCompanies[0].name.includes('<'), 'markup characters are swapped out');
    assert.strictEqual(b.propertyId, null);
    assert.strictEqual((await ma('POST', '/api/ma', { name: 'Y', adminUsername: 'yy.admin' })).status, 403);
    r = await ma('POST', '/api/properties', { name: 'Harbour Vista', address: 'Telok Blangah', units: 240 });
    const propId = r.json.id;
    r = await ma('POST', '/api/users', { role: 'property_manager', propertyId: propId, username: 'vista.pm', displayName: 'Pat' });
    assert.strictEqual(r.status, 201, r.text);
    const pmPw = r.json.account.oneTimePassword;
    assert.strictEqual((await ma('POST', '/api/users', { role: 'property_manager', propertyId: 'prop-riviera', username: 'sneaky.pm' })).status, 403, 'not into another company\'s property');
    assert.strictEqual((await ma('POST', '/api/users', { role: 'ma_admin', maId, username: 'second.admin' })).status, 403);
    assert.strictEqual((await ma('POST', '/api/session/property', { propertyId: 'prop-riviera' })).status, 404);

    // Property manager: works only in own property, adds a unit, then resident and security sign-ins.
    const pm = await signIn('vista.pm', pmPw, 'vista-manager-pass');
    b = await state(pm);
    assert.strictEqual(b.propertyId, propId);
    assert.strictEqual(b.state.units.length, 0, 'a new property starts empty');
    r = await save(pm, s => {
      s.units.push({ unit: '#03-01', owner: 'Rita <script>x</script>', email: 'r@x.sg', phone: '+65 9000 0001', occType: 'Owner-occupied', residents: 2, residentsNote: '', monthlyFee: 500, feeStatus: 'Unpaid' });
      s.units.push({ unit: '#03-02', owner: 'Sam', email: 's@x.sg', phone: '+65 9000 0002', occType: 'Owner-occupied', residents: 1, residentsNote: '', monthlyFee: 500, feeStatus: 'Unpaid' });
      s.guests.push({ id: 'g-sam', name: 'Sam guest', unit: '#03-02', status: 'Active', qrId: 'Q1' });
      s.platform.properties[0].name = 'Harbour Vista Residences';
    });
    assert.strictEqual(r.status, 200, r.text);
    b = await state(pm);
    assert.ok(!b.state.units[0].owner.includes('<'));
    assert.strictEqual(b.state.platform.properties[0].name, 'Harbour Vista Residences');
    assert.strictEqual((await pm('POST', '/api/users', { role: 'resident', unit: '#99-99', username: 'ghost' })).status, 400);
    r = await pm('POST', '/api/users', { role: 'resident', unit: '#03-01', username: 'rita', displayName: 'Rita' });
    const ritaPw = r.json.account.oneTimePassword;
    r = await pm('POST', '/api/users', { role: 'security', username: 'guard1', displayName: 'Guard One' });
    const guardPw = r.json.account.oneTimePassword;
    assert.strictEqual((await pm('POST', '/api/users', { role: 'property_manager', username: 'pm2' })).status, 403);
    assert.strictEqual((await pm('POST', '/api/properties', { name: 'Nope' })).status, 403);

    // A stale save is refused and returns the current copy.
    const stale = await state(pm);
    await save(pm, s => { s.announcements.push({ id: 'a1', title: 'Water tank cleaning' }); });
    r = await pm('PUT', '/api/state', { propertyId: stale.propertyId, version: stale.version, state: stale.state });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.boot.state.announcements.length, 1);

    // Resident: sent to the resident app, sees only own unit, cannot approve own request or touch others' data.
    const rita = await signIn('rita', ritaPw, 'rita-own-password');
    assert.strictEqual((await rita('GET', '/index.html')).location, '/resident-app.html');
    b = await state(rita);
    assert.deepStrictEqual(b.state.units.map(u => u.unit), ['#03-01']);
    assert.strictEqual(b.state.guests.length, 0, 'other units\' guests are not sent');
    assert.strictEqual(b.state.announcements.length, 1);
    r = await save(rita, s => {
      s.guests.push({ id: 'g-rita', name: 'Rita guest', unit: '#03-01', status: 'Active' });
      s.guests.push({ id: 'g-evil', name: 'Planted', unit: '#03-02', status: 'Active' });
      s.renovationRequests.push({ id: 'rn1', unit: '#03-01', work: 'Kitchen', status: 'Approved' });
      s.feeRecords['#03-01'] = { Dec: 'paid' };
      s.units[0].feeStatus = 'Paid';
      s.announcements = [];
    });
    assert.strictEqual(r.status, 200, r.text);
    b = await state(pm);
    assert.deepStrictEqual(b.state.guests.map(g => g.id).sort(), ['g-rita', 'g-sam']);
    assert.strictEqual(b.state.renovationRequests[0].status, 'Pending review', 'the office decides, not the resident');
    assert.strictEqual(b.state.units[0].feeStatus, 'Unpaid');
    assert.deepStrictEqual(b.state.feeRecords, {});
    assert.strictEqual(b.state.announcements.length, 1);
    await save(pm, s => { s.renovationRequests[0].status = 'Approved'; });
    await save(rita, s => { s.renovationRequests[0].work = 'Kitchen and bath'; s.renovationRequests[0].status = 'Pending review'; });
    assert.strictEqual((await state(pm)).state.renovationRequests[0].status, 'Approved', 'an approval survives the resident\'s next save');

    // Security: reads visitors and approved works, not fees; may log visitors only.
    const guard = await signIn('guard1', guardPw, 'guard-own-password');
    b = await state(guard);
    assert.strictEqual(b.state.units[0].monthlyFee, undefined);
    assert.strictEqual(b.state.units[0].email, undefined);
    assert.strictEqual(b.state.renovationRequests.length, 1);
    await save(guard, s => { s.accessLog.push({ time: '9:00am', identity: 'Walk-in', unit: '#03-02', outcome: 'Granted' }); s.units = []; s.announcements = []; });
    b = await state(pm);
    assert.strictEqual(b.state.accessLog.length, 1);
    assert.strictEqual(b.state.units.length, 2);

    // PayNow sandbox: forged webhook refused; a signed one marks the fee paid once.
    r = await rita('POST', '/api/v1/payments/intent', { unit: '#03-02', period: 'December 2026', amount: 500 });
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.json.unit, '#03-01', 'a resident can only pay for their own unit');
    const intentId = r.json.id;
    assert.strictEqual((await anon('GET', `/api/v1/payments/intent/${intentId}`)).status, 401);
    assert.strictEqual((await anon('POST', '/api/v1/webhooks/payment', '{"transactionId":"x","status":"paid"}', { 'X-Signature': 'bad' })).status, 401);
    assert.strictEqual((await rita('POST', `/api/v1/sandbox/simulate-payment/${intentId}`, {})).status, 200);
    assert.strictEqual((await rita('GET', `/api/v1/payments/intent/${intentId}`)).json.status, 'paid');
    await rita('POST', `/api/v1/sandbox/simulate-payment/${intentId}`, {});
    b = await state(pm);
    assert.strictEqual(b.state.payments.length, 1);
    assert.strictEqual(b.state.units[0].feeStatus, 'Paid');
    assert.strictEqual(Object.values(b.state.feeRecords['#03-01'])[0], 'paid');

    // Strata ledger: the manager raises contributions; the resident sees only their own invoice.
    const X = globalThis.MXStrata;
    const sixtyAgo = X.addDays((await state(pm)).today, -60), inTen = X.addDays((await state(pm)).today, 10);
    r = await save(pm, s => {
      s.units[0].shareValue = 6; s.units[1].shareValue = 5;
      s.ledger = { ...X.DEFAULT_LEDGER, mgmtRate: 10, sinkRate: 2 };
      let n = 0; X.runLevy(s, sixtyAgo, (p) => `${p}-t${++n}`);
      s.meetings.push({ id: 'm1', type: 'Annual General Meeting', date: inTen, status: 'Voting open', attendance: { '#03-02': { inPerson: true } }, motions: [{ id: 'q1', title: 'Budget', resolutionType: 'Ordinary resolution', votes: { '#03-02': 'against' } }] });
    });
    assert.strictEqual(r.status, 200, r.text);
    b = await state(rita);
    assert.deepStrictEqual(b.state.levyInvoices.map(i => [i.unit, i.mgmt + i.sink]), [['#03-01', 216]], '6 shares x $12 x 3 months');
    assert.deepStrictEqual(b.state.meetings[0].motions[0].votes, {}, 'another unit\'s vote is not shown');
    assert.deepStrictEqual(b.state.meetings[0].attendance, {});
    // In arrears 3 days before the meeting: the vote is not counted.
    await save(rita, s => { s.meetings[0].motions[0].votes['#03-01'] = 'for'; });
    assert.deepStrictEqual((await state(pm)).state.meetings[0].motions[0].votes, { '#03-02': 'against' });
    // Paying through the sandbox clears the oldest invoice; then the vote counts, for own unit only.
    r = await rita('POST', '/api/v1/payments/intent', { period: 'Contributions', amount: 216 });
    await rita('POST', `/api/v1/sandbox/simulate-payment/${r.json.id}`, {});
    b = await state(pm);
    assert.strictEqual(b.state.levyInvoices.find(i => i.unit === '#03-01').paid, 216);
    assert.strictEqual(b.state.receipts.length, 1);
    await save(rita, s => { s.meetings[0].motions[0].votes['#03-01'] = 'for'; s.meetings[0].motions[0].votes['#03-02'] = 'for'; s.meetings[0].status = 'Closed'; s.levyInvoices = []; });
    b = await state(pm);
    assert.deepStrictEqual(b.state.meetings[0].motions[0].votes, { '#03-02': 'against', '#03-01': 'for' });
    assert.strictEqual(b.state.meetings[0].status, 'Voting open');
    assert.strictEqual(b.state.levyInvoices.length, 2, 'a resident cannot remove invoices');
    assert.strictEqual(X.motionResult(b.state, b.state.meetings[0], b.state.meetings[0].motions[0]).carried, true, '#03-02 still owes, so its vote against is not counted; only #03-01 (for) is');
    // Head office sees each of its properties in a few numbers; a property manager does not.
    r = await ma('GET', '/api/portfolio');
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.json.properties.length, 1);
    assert.strictEqual(r.json.properties[0].overdue, 180, '5 shares x $12 x 3 months, 30 days past due');
    assert.strictEqual(r.json.properties[0].unitsInArrears, 1);
    assert.strictEqual((await pm('GET', '/api/portfolio')).status, 403);
    assert.strictEqual((await sa('GET', '/api/portfolio')).json.properties.length, 2);

    // Deposits, security desk, retention and the activity log.
    r = await save(pm, s => {
      s.deposits.push({ id: 'd1', refId: 'x1', unit: '#03-01', kind: 'Renovation', amount: 1000, status: 'Held' }, { id: 'd2', refId: 'x2', unit: '#03-02', kind: 'Renovation', amount: 800, status: 'Held' });
      s.privacy = { visitorRetentionDays: 30, collectId: false, idReason: '' };
      s.guests.push({ id: 'g-old', name: 'Long ago', unit: '#03-02', status: 'Departed', validTo: '2000-01-01T10:00' });
      s.accessLog.push({ date: '2000-01-01', time: '9am', identity: 'Old line', unit: '#03-02', outcome: 'Granted' });
    });
    assert.strictEqual(r.status, 200, r.text);
    b = await state(pm);
    assert.ok(!b.state.guests.some(g => g.id === 'g-old') && !b.state.accessLog.some(l => l.identity === 'Old line'), 'records past the retention period are dropped on save');
    assert.deepStrictEqual((await state(rita)).state.deposits.map(d => d.id), ['d1'], 'a resident sees only their own deposit');
    await save(rita, s => { s.deposits = []; });
    assert.strictEqual((await state(pm)).state.deposits.length, 2);
    await save(guard, s => { s.incidents.push({ id: 'i1', date: b.today, time: '9pm', category: 'Noise', location: 'L3', desc: 'Music', reportedBy: 'Guard One', status: 'Open', action: '' }); s.patrolRounds.push({ id: 'r1', checks: {} }); s.deposits = []; s.privacy = { visitorRetentionDays: 0 }; });
    b = await state(pm);
    assert.strictEqual(b.state.incidents.length, 1); assert.strictEqual(b.state.patrolRounds.length, 1);
    assert.strictEqual(b.state.deposits.length, 2); assert.strictEqual(b.state.privacy.visitorRetentionDays, 30, 'security cannot change the retention setting');
    assert.strictEqual((await state(guard)).state.deposits.length, 0);
    r = await pm('GET', '/api/audit');
    assert.ok(r.json.entries.some(e => e.action === 'Created sign-in' && /rita/.test(e.detail)));
    assert.ok(r.json.entries.every(e => !/frontline|Added managing agent/.test(e.action + e.detail)), 'a property manager sees only their own property\'s activity');
    assert.ok((await ma('GET', '/api/audit')).json.entries.some(e => e.action === 'Added property'));
    assert.ok((await sa('GET', '/api/audit')).json.entries.some(e => e.action === 'Added managing agent'));
    assert.strictEqual((await rita('GET', '/api/audit')).status, 403);
    // The daily sweep clears old records even when nobody saves.
    await app.pool.query(`UPDATE properties SET state = jsonb_set(state, '{guests}', state->'guests' || '[{"id":"g-old2","unit":"#03-02","validTo":"2000-01-01T10:00"}]'::jsonb) WHERE id = $1`, [propId]);
    await app.retentionSweep();
    assert.ok(!(await state(pm)).state.guests.some(g => g.id === 'g-old2'));

    // Moving in and out: the resident asks, the office decides, security sees only what is approved.
    await save(rita, s => { s.moveRequests.push({ id: 'mv-r', unit: '#03-01', kind: 'Move out', date: b.today, window: 'Morning', status: 'Approved' }, { id: 'mv-x', unit: '#03-02', kind: 'Move in', date: b.today, window: 'Morning', status: 'Approved' }); });
    b = await state(pm);
    assert.deepStrictEqual(b.state.moveRequests.map(m => [m.id, m.status]), [['mv-r', 'Pending review']], 'a resident cannot approve their own move or file one for another unit');
    assert.strictEqual((await state(guard)).state.moveRequests.length, 0);
    await save(pm, s => { s.moveRequests[0].status = 'Approved'; });
    assert.deepStrictEqual((await state(guard)).state.moveRequests.map(m => m.id), ['mv-r']);
    assert.strictEqual((await state(rita)).state.moveRequests[0].status, 'Approved');
    // A resident can add a household member (the office approves) and cancel their own guest's pass.
    await save(rita, s => { s.householdMembers.push({ id: 'hm1', unit: '#03-01', name: 'Mei', relationship: 'Spouse', status: 'Approved' }); s.guests.find(g => g.id === 'g-rita').status = 'Cancelled'; });
    b = await state(pm);
    assert.strictEqual(b.state.householdMembers[0].status, 'Pending review');
    assert.strictEqual(b.state.guests.find(g => g.id === 'g-rita').status, 'Cancelled');
    assert.strictEqual(b.state.guests.find(g => g.id === 'g-sam').status, 'Active');
    assert.strictEqual((await state(guard)).state.householdMembers.length, 0);
    // A notice for another building is not sent to this resident.
    await save(pm, s => { s.units[0].block = 'Tower A'; s.announcements.push({ id: 'a-b', title: 'Tower B lift', audience: 'Tower B' }, { id: 'a-a', title: 'Tower A lift', audience: 'Tower A' }); });
    assert.deepStrictEqual((await state(rita)).state.announcements.map(x => x.id).sort(), ['a-a', 'a1']);

    // Door station: its own key, face enrolment with consent and approval, calls and the lock.
    r = await pm('POST', '/api/doors', { name: 'Main lobby' });
    assert.strictEqual(r.status, 201, r.text);
    const doorId = r.json.id, dev = { Authorization: 'Bearer ' + r.json.key };
    assert.strictEqual((await anon('GET', '/api/door/v1/hello', undefined, { Authorization: 'Bearer mxd_wrong' })).status, 401);
    assert.strictEqual((await anon('GET', '/api/doors')).status, 401);
    assert.strictEqual((await rita('POST', '/api/doors', { name: 'Mine' })).status, 404, 'a resident cannot add a door station');
    r = await anon('GET', '/api/door/v1/hello', undefined, dev);
    assert.deepStrictEqual(r.json.units.map(u => u.unit), ['#03-01', '#03-02']);
    assert.ok(!JSON.stringify(r.json).includes('Rita'), 'the door tablet is given unit numbers, not names');
    const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
    assert.strictEqual((await rita('POST', '/api/face', { photo, consent: false })).status, 400, 'no consent, no enrolment');
    assert.strictEqual((await rita('POST', '/api/face', { photo: 'data:text/html;base64,PHNjcmlwdD4=', consent: true })).status, 400);
    assert.strictEqual((await rita('POST', '/api/face', { photo, consent: true })).status, 201);
    assert.strictEqual((await anon('GET', '/api/door/v1/faces', undefined, dev)).json.faces.length, 0, 'nothing reaches the door before the office approves');
    assert.strictEqual((await guard('GET', '/api/doors')).json.faces.length, 0, 'security does not see face photos');
    r = await pm('GET', '/api/doors');
    assert.strictEqual(r.json.faces[0].status, 'Pending review');
    const faceId = r.json.faces[0].id;
    assert.strictEqual((await rita('POST', `/api/faces/${faceId}/decide`, { decision: 'approve' })).status, 404, 'a resident cannot approve their own face');
    assert.strictEqual((await pm('POST', `/api/faces/${faceId}/decide`, { decision: 'approve' })).status, 200);
    r = await anon('GET', '/api/door/v1/faces', undefined, dev);
    assert.deepStrictEqual(r.json.faces.map(f => [f.unit, f.status, f.photo]), [['#03-01', 'active', photo]]);
    assert.strictEqual((await anon('POST', '/api/door/v1/events', { type: 'face_match', faceId }, dev)).json.known, true);
    assert.strictEqual((await anon('POST', '/api/door/v1/events', { type: 'face_match', faceId: 'fc-nope' }, dev)).json.known, false);
    b = await state(pm);
    assert.deepStrictEqual(b.state.accessLog.slice(0, 2).map(l => l.outcome), ['Denied', 'Granted']);
    // A call: only the dialled unit's resident can answer and open the door.
    assert.strictEqual((await anon('POST', '/api/door/v1/calls', { unit: '#99-99' }, dev)).status, 404);
    r = await anon('POST', '/api/door/v1/calls', { unit: '#03-01' }, dev);
    const callId = r.json.id;
    assert.strictEqual((await guard('POST', `/api/calls/${callId}/answer`, {})).status, 404);
    assert.strictEqual((await rita('POST', `/api/calls/${callId}/unlock`, {})).status, 403, 'answer before opening the door');
    assert.strictEqual((await rita('POST', `/api/calls/${callId}/answer`, {})).status, 200);
    assert.strictEqual((await rita('POST', `/api/calls/${callId}/answer`, {})).status, 409);
    assert.strictEqual((await rita('POST', `/api/calls/${callId}/signal`, { data: { sdp: { type: 'answer', sdp: 'x' } } })).status, 200);
    assert.strictEqual((await anon('GET', '/api/door/v1/commands?wait=0', undefined, dev)).json.commands.length, 0);
    assert.strictEqual((await rita('POST', `/api/calls/${callId}/unlock`, {})).status, 200);
    r = await anon('GET', '/api/door/v1/commands?wait=0', undefined, dev);
    assert.deepStrictEqual(r.json.commands.map(c => c.action), ['unlock']);
    assert.strictEqual((await anon('GET', '/api/door/v1/commands?wait=0', undefined, dev)).json.commands.length, 0, 'an unlock is delivered once');
    assert.strictEqual((await anon('POST', `/api/door/v1/calls/${callId}/end`, {}, dev)).status, 200);
    assert.strictEqual((await rita('POST', `/api/calls/${callId}/unlock`, {})).status, 404, 'no opening the door after the call has ended');
    assert.strictEqual((await guard('POST', `/api/doors/${doorId}/unlock`, {})).status, 404);
    assert.strictEqual((await pm('POST', `/api/doors/${doorId}/unlock`, {})).status, 200);
    assert.strictEqual((await anon('GET', '/api/door/v1/commands?wait=0', undefined, dev)).json.commands.length, 1);
    // A tablet station with its own lock controller: the order goes to the controller, the tablet is only told.
    r = await pm('POST', '/api/doors', { name: 'Lobby relay box', kind: 'lock' });
    const lockId = r.json.id, lockDev = { Authorization: 'Bearer ' + r.json.key };
    assert.strictEqual((await pm('POST', '/api/doors', { name: 'Bad', lockId: 'door-nope' })).status, 400);
    r = await pm('POST', '/api/doors', { name: 'Side gate tablet', lockId });
    const tabId = r.json.id, tab = { Authorization: 'Bearer ' + r.json.key };
    assert.strictEqual((await anon('GET', '/api/door/v1/hello', undefined, lockDev)).json.units, undefined, 'a lock controller is not given the unit list');
    assert.strictEqual((await anon('GET', '/api/door/v1/faces', undefined, lockDev)).status, 403, 'a lock controller is not given faces');
    assert.strictEqual((await anon('POST', '/api/door/v1/calls', { unit: '#03-01' }, lockDev)).status, 403);
    assert.strictEqual((await anon('POST', '/api/door/v1/events', { type: 'unknown_face' }, lockDev)).status, 403);
    assert.strictEqual((await anon('GET', '/api/door/v1/hello', undefined, tab)).json.device.separateLock, true);
    r = await anon('POST', '/api/door/v1/calls', { unit: '#03-01' }, tab);
    const call2 = r.json.id;
    assert.strictEqual((await rita('POST', `/api/calls/${call2}/answer`, {})).status, 200);
    r = await rita('POST', `/api/calls/${call2}/unlock`, {});
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.connected, true);
    r = await anon('GET', '/api/door/v1/commands?wait=0', undefined, tab);
    assert.deepStrictEqual(r.json.commands.map(c => c.action), ['notice'], 'the tablet is told, not asked to unlock');
    r = await anon('GET', '/api/door/v1/commands?wait=0', undefined, lockDev);
    assert.deepStrictEqual(r.json.commands.map(c => c.action), ['unlock']);
    const cmdId = r.json.commands[0].id;
    assert.strictEqual((await anon('POST', `/api/door/v1/commands/${cmdId}/done`, { result: 'opened' }, tab)).status, 404, 'only the device that took the order can confirm it');
    assert.strictEqual((await anon('POST', `/api/door/v1/commands/${cmdId}/done`, { result: 'opened' }, lockDev)).status, 200);
    assert.strictEqual((await anon('POST', `/api/door/v1/commands/${cmdId}/done`, { result: 'opened' }, lockDev)).status, 404, 'confirmed once');
    r = await pm('GET', '/api/doors');
    assert.ok(r.json.devices.find(d => d.id === lockId).lastOpened, 'the office sees when the lock last confirmed');
    assert.strictEqual(r.json.devices.find(d => d.id === tabId).lockId, lockId);
    assert.strictEqual((await anon('POST', `/api/door/v1/calls/${call2}/end`, {}, tab)).status, 200);
    // A station set to open on answer releases the lock when the resident picks up, without a separate unlock.
    assert.strictEqual(r.json.devices.find(d => d.id === tabId).openOnAnswer, false, 'off unless asked for');
    r = await pm('POST', '/api/doors', { name: 'Main gate tablet', lockId, openOnAnswer: true });
    const gate = { Authorization: 'Bearer ' + r.json.key };
    r = await anon('POST', '/api/door/v1/calls', { unit: '#03-01' }, gate);
    const call3 = r.json.id;
    assert.deepStrictEqual((await anon('GET', '/api/door/v1/commands?wait=0', undefined, lockDev)).json.commands, [], 'nothing opens while it rings');
    r = await rita('POST', `/api/calls/${call3}/answer`, {});
    assert.strictEqual(r.json.opened, true);
    assert.deepStrictEqual((await anon('GET', '/api/door/v1/commands?wait=0', undefined, lockDev)).json.commands.map(c => c.action), ['unlock']);
    assert.strictEqual((await anon('POST', `/api/door/v1/calls/${call3}/end`, {}, gate)).status, 200);
    // An existing station can be pointed at a lock controller and set to open on answer afterwards.
    assert.strictEqual((await pm('PATCH', `/api/doors/${tabId}`, { lockId: 'door-nope' })).status, 400);
    assert.strictEqual((await pm('PATCH', `/api/doors/${lockId}`, { openOnAnswer: true })).status, 400);
    assert.strictEqual((await pm('PATCH', `/api/doors/${tabId}`, { lockId, openOnAnswer: true })).status, 200);
    r = (await pm('GET', '/api/doors')).json.devices.find(d => d.id === tabId);
    assert.strictEqual(r.lockId, lockId); assert.strictEqual(r.openOnAnswer, true);
    assert.strictEqual((await pm('PATCH', `/api/doors/${tabId}`, { lockId: '', openOnAnswer: false })).status, 200);
    assert.strictEqual((await pm('DELETE', `/api/doors/${lockId}`)).status, 200);
    assert.strictEqual((await pm('GET', '/api/doors')).json.devices.find(d => d.id === tabId).lockId, null, 'removing the controller hands the lock back to the station');

    // Withdrawing consent deletes the photo and tells the door to forget it.
    assert.strictEqual((await rita('DELETE', '/api/face')).status, 200);
    r = await anon('GET', '/api/door/v1/faces', undefined, dev);
    assert.deepStrictEqual(r.json.faces.map(f => [f.status, f.photo]), [['removed', null]]);
    assert.strictEqual((await anon('POST', '/api/door/v1/events', { type: 'face_match', faceId }, dev)).json.known, false);
    assert.strictEqual((await rita('GET', '/api/face')).json.face, null);

    // The sample property belongs to the other company and has its dated sample data moved to today.
    const fr = await signIn('frontline.admin', frontPw, 'frontline-admin-pass');
    b = await state(fr);
    assert.strictEqual(b.propertyId, 'prop-riviera');
    assert.strictEqual(b.state.units.length, 5);
    assert.strictEqual(b.state.bookings[0].date, b.today);

    // Suspending a managing agent locks out everyone under it; new password signs a person out.
    await save(sa, s => { s.platform.maCompanies.find(m => m.id === maId).status = 'Suspended'; });
    assert.strictEqual((await pm('GET', '/api/state')).status, 401);
    assert.strictEqual((await rita('GET', '/api/state')).status, 401);
    assert.strictEqual((await anon('POST', '/api/login', { username: 'rita', password: 'rita-own-password' })).status, 403);
    assert.strictEqual((await fr('GET', '/api/state')).status, 200);
    await save(sa, s => { s.platform.maCompanies.find(m => m.id === maId).status = 'Active'; });
    assert.strictEqual((await pm('GET', '/api/state')).status, 200);
    const users = (await pm('GET', '/api/users')).json.users;
    assert.deepStrictEqual(users.map(u => u.username).sort(), ['guard1', 'rita']);
    r = await pm('POST', `/api/users/${users.find(u => u.username === 'rita').id}/reset`, {});
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await rita('GET', '/api/state')).status, 401);
    const saUsers = (await sa('GET', '/api/users')).json.users;
    assert.strictEqual((await pm('POST', `/api/users/${saUsers.find(u => u.username === 'frontline.admin').id}/reset`, {})).status, 403);

    // Five wrong passwords lock the sign-in.
    for (let i = 0; i < 5; i++) await anon('POST', '/api/login', { username: 'guard1', password: 'nope' });
    assert.strictEqual((await anon('POST', '/api/login', { username: 'guard1', password: 'guard-own-password' })).status, 429);

    console.log('All server checks passed.');
  } catch (e) { failed = true; console.error(e); }
  finally {
    app.server.close(); await app.pool.end(); await pg.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(failed ? 1 : 0);
  }
})();
