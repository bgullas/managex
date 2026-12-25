/* ManAgeX strata rules, as plain functions over a property's data.
   Used by the MA portal, the resident app and the server (which loads this same file), so
   a levy, an arrears figure or a vote count is worked out one way everywhere.

   Money is kept in cents inside the sums and rounded once, so that splitting a payment
   across invoices never loses or invents a cent.

   The meeting rules follow BCA's Strata Management Guides 3 and 4: quorum at 30% of the
   aggregate share value, a special resolution needs at least 75% of the share value of the
   valid votes cast, notice is 14 days (21 when a special resolution is on the agenda), an
   owner who still owes contributions 3 days before the meeting cannot vote, and one proxy
   holder may act for at most 2% of the lots or 2 lots, whichever is more. These are
   working aids; the managing agent remains responsible for checking the Act. */
(function (global) {
  const DAY = 86400000;
  const cents = (n) => Math.round((Number(n) || 0) * 100);
  const dollars = (c) => Math.round(c) / 100;
  const dateNum = (iso) => Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
  const addDays = (iso, n) => new Date(dateNum(iso) + n * DAY).toISOString().slice(0, 10);
  const addMonths = (iso, n) => {
    const d = new Date(dateNum(iso));
    const day = d.getUTCDate();
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return d.toISOString().slice(0, 10);
  };
  const daysBetween = (fromIso, toIso) => Math.round((dateNum(toIso) - dateNum(fromIso)) / DAY);
  const quarterLabel = (iso) => `Q${Math.floor((Number(String(iso).slice(5, 7)) - 1) / 3) + 1} ${String(iso).slice(0, 4)}`;
  const quarterStart = (iso) => {
    const m = Math.floor((Number(String(iso).slice(5, 7)) - 1) / 3) * 3 + 1;
    return `${String(iso).slice(0, 4)}-${String(m).padStart(2, '0')}-01`;
  };

  const DEFAULT_LEDGER = { mgmtRate: 0, sinkRate: 0, gstRegistered: false, gstRate: 9, interestRate: 10, dueDays: 30, openingMgmt: 0, openingSink: 0 };
  const ledgerOf = (s) => ({ ...DEFAULT_LEDGER, ...(s.ledger || {}) });
  const invoices = (s) => s.levyInvoices || [];

  /* ── levy ── */
  const invoiceTotal = (inv) => dollars(cents(inv.mgmt) + cents(inv.sink) + cents(inv.gst) + cents(inv.interest));
  const outstanding = (inv) => dollars(cents(invoiceTotal(inv)) - cents(inv.paid));

  /* One quarter's contribution for a unit: rate per share per month × share value × 3. */
  function levyFor(s, unit) {
    const L = ledgerOf(s);
    const share = Number(unit.shareValue) || 0;
    const mgmt = cents(L.mgmtRate) * share * 3, sink = cents(L.sinkRate) * share * 3;
    const gst = L.gstRegistered ? Math.round((mgmt + sink) * (Number(L.gstRate) || 0) / 100) : 0;
    return { mgmt: dollars(mgmt), sink: dollars(sink), gst: dollars(gst), total: dollars(mgmt + sink + gst) };
  }

  /* Raise the quarter's invoices. A unit already invoiced for that quarter is skipped, so
     running it twice does no harm. Returns the invoices added. */
  function runLevy(s, issuedIso, makeId) {
    const L = ledgerOf(s);
    const period = quarterLabel(issuedIso);
    s.levyInvoices = invoices(s);
    const added = [];
    for (const u of s.units || []) {
      if (!(Number(u.shareValue) > 0)) continue;
      if (s.levyInvoices.some(i => i.unit === u.unit && i.period === period)) continue;
      const amt = levyFor(s, u);
      if (!(amt.total > 0)) continue;
      const no = `LV-${period.replace(' ', '-')}-${u.unit.replace(/[^0-9]/g, '')}`;
      const inv = { id: makeId('lv'), no, unit: u.unit, period, issued: issuedIso, due: addDays(issuedIso, Number(L.dueDays) || 30), mgmt: amt.mgmt, sink: amt.sink, gst: amt.gst, interest: 0, paid: 0 };
      s.levyInvoices.push(inv); added.push(inv);
    }
    return added;
  }

  /* Simple interest on what is still owed, from the day after the due date. */
  function accruedInterest(s, inv, todayIso) {
    const late = daysBetween(inv.due, todayIso);
    const owed = cents(inv.mgmt) + cents(inv.sink) + cents(inv.gst) - cents(inv.paid);
    if (late <= 0 || owed <= 0) return 0;
    return dollars(Math.round(owed * (Number(ledgerOf(s).interestRate) || 0) / 100 * late / 365));
  }

  /* Put a payment against the unit's oldest unpaid invoices first. Anything left over is
     kept as a credit on the receipt. */
  function allocateReceipt(s, unit, amount, meta, makeId) {
    s.receipts = s.receipts || [];
    let left = cents(amount);
    const applied = [];
    const open = invoices(s).filter(i => i.unit === unit && outstanding(i) > 0).sort((a, b) => dateNum(a.due) - dateNum(b.due));
    for (const inv of open) {
      if (left <= 0) break;
      const take = Math.min(left, cents(outstanding(inv)));
      inv.paid = dollars(cents(inv.paid) + take);
      left -= take;
      applied.push({ invoiceId: inv.id, no: inv.no, amount: dollars(take) });
    }
    const receipt = { id: makeId('rc'), unit, date: meta.date, amount: dollars(cents(amount)), method: meta.method || 'PayNow', ref: meta.ref || '', applied, credit: dollars(left) };
    s.receipts.unshift(receipt);
    return receipt;
  }

  function unitBalance(s, unit) {
    const owed = invoices(s).filter(i => i.unit === unit).reduce((a, i) => a + cents(outstanding(i)), 0);
    const credit = (s.receipts || []).filter(r => r.unit === unit).reduce((a, r) => a + cents(r.credit), 0);
    return dollars(owed - credit);
  }

  /* What each unit owes, split by how long it has been overdue. */
  function ageing(s, todayIso) {
    const rows = new Map();
    for (const inv of invoices(s)) {
      const owed = cents(outstanding(inv));
      if (owed <= 0) continue;
      const late = daysBetween(inv.due, todayIso);
      const row = rows.get(inv.unit) || { unit: inv.unit, notDue: 0, d30: 0, d60: 0, d90: 0, over90: 0, total: 0, oldestDue: inv.due, interest: 0 };
      const bucket = late <= 0 ? 'notDue' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'over90';
      row[bucket] += owed; row.total += owed;
      row.interest += cents(accruedInterest(s, inv, todayIso));
      if (dateNum(inv.due) < dateNum(row.oldestDue)) row.oldestDue = inv.due;
      rows.set(inv.unit, row);
    }
    return [...rows.values()].map(r => ({ ...r, notDue: dollars(r.notDue), d30: dollars(r.d30), d60: dollars(r.d60), d90: dollars(r.d90), over90: dollars(r.over90), total: dollars(r.total), interest: dollars(r.interest), overdue: dollars(r.total - r.notDue) }))
      .sort((a, b) => b.overdue - a.overdue);
  }
  const totalOverdue = (s, todayIso) => dollars(ageing(s, todayIso).reduce((a, r) => a + cents(r.overdue), 0));

  /* Money in each fund: opening balance, plus each receipt shared between the funds in the
     proportion its invoice was raised, less what was spent from the fund. GST collected is
     owed to IRAS and belongs to neither fund. */
  function fundBalances(s) {
    const L = ledgerOf(s);
    let mgmt = cents(L.openingMgmt), sink = cents(L.openingSink), gst = 0, interest = 0;
    for (const inv of invoices(s)) {
      const paid = cents(inv.paid);
      const total = cents(invoiceTotal(inv));
      if (paid <= 0 || total <= 0) continue;
      const share = (part) => Math.round(paid * cents(part) / total);
      const m = share(inv.mgmt), k = share(inv.sink), g = share(inv.gst);
      mgmt += m; sink += k; gst += g; interest += paid - m - k - g;
    }
    mgmt += interest; // late interest is income of the management fund
    for (const e of s.fundExpenses || []) { if (e.fund === 'Sinking') sink -= cents(e.amount); else mgmt -= cents(e.amount); }
    return { mgmt: dollars(mgmt), sink: dollars(sink), gstCollected: dollars(gst) };
  }

  /* ── meetings ── */
  const totalShare = (s) => (s.units || []).reduce((a, u) => a + (Number(u.shareValue) || 0), 0);
  const shareOf = (s, unit) => Number(((s.units || []).find(u => u.unit === unit) || {}).shareValue) || 0;

  /* An owner may vote only if nothing that fell due on or before 3 days ahead of the
     meeting is still unpaid. */
  function eligibleToVote(s, unit, meetingDateIso) {
    const cutOff = addDays(meetingDateIso, -3);
    return !invoices(s).some(i => i.unit === unit && outstanding(i) > 0 && dateNum(i.due) <= dateNum(cutOff));
  }
  const needsLongNotice = (m) => (m.motions || []).some(x => x.resolutionType !== 'Ordinary resolution');
  const noticeDays = (m) => needsLongNotice(m) ? 21 : 14;
  const noticeDeadline = (m) => addDays(m.date, -noticeDays(m));
  const proxyCap = (lots) => Math.max(2, Math.floor((Number(lots) || 0) * 0.02));

  function quorum(s, m) {
    const total = totalShare(s);
    const present = Object.keys(m.attendance || {}).filter(u => eligibleToVote(s, u, m.date)).reduce((a, u) => a + shareOf(s, u), 0);
    const pct = total ? present / total * 100 : 0;
    return { total, present, pct: Math.round(pct * 10) / 10, met: total > 0 && pct >= 30 };
  }
  /* Proxy holders acting for more units than the cap allows. */
  function proxyBreaches(m, lots) {
    const count = {};
    for (const v of Object.values(m.attendance || {})) if (v && v.proxy) count[v.proxy] = (count[v.proxy] || 0) + 1;
    const cap = proxyCap(lots);
    return Object.entries(count).filter(([, n]) => n > cap).map(([name, n]) => ({ name, units: n, cap }));
  }
  /* Count a motion by share value. Abstentions are not valid votes cast. */
  function motionResult(s, m, motion) {
    let forS = 0, againstS = 0, abstainS = 0, votes = 0;
    for (const [unit, choice] of Object.entries(motion.votes || {})) {
      if (!eligibleToVote(s, unit, m.date)) continue;
      const sv = shareOf(s, unit); votes++;
      if (choice === 'for') forS += sv; else if (choice === 'against') againstS += sv; else abstainS += sv;
    }
    const cast = forS + againstS;
    const pctFor = cast ? Math.round(forS / cast * 1000) / 10 : 0;
    const special = motion.resolutionType === 'Special resolution';
    const carried = cast > 0 && (special ? forS * 4 >= cast * 3 : forS > againstS);
    return { forShare: forS, againstShare: againstS, abstainShare: abstainS, votes, pctFor, threshold: special ? 'at least 75%' : 'more than 50%', carried };
  }

  /* ── statutory calendar ── */
  /* Recurring duties suggested from a building's profile. Each carries where it comes
     from; cycles are editable because the authorities set and change them. */
  function complianceTemplate(profile, todayIso) {
    const p = profile || {};
    const age = p.yearBuilt ? Number(todayIso.slice(0, 4)) - Number(p.yearBuilt) : 0;
    const items = [];
    const add = (name, authority, months, basis, nextDue) => items.push({ name, authority, months, basis, lastDone: '', nextDue: nextDue || addMonths(todayIso, months), notes: '' });
    const cycleDue = (years) => {
      if (!p.yearBuilt) return addMonths(todayIso, years * 12);
      let y = Number(p.yearBuilt) + years;
      while (y < Number(todayIso.slice(0, 4))) y += years;
      return `${y}-12-31`;
    };
    if (p.over24m && p.fireSystem) add('Fire Certificate renewal', 'SCDF', 12, 'Buildings over 24 m with a fire alarm, sprinkler or wet riser. Apply 2 months before expiry.');
    for (let i = 1; i <= (Number(p.lifts) || 0); i++) add(`Lift ${i}: Permit to Operate`, 'BCA', 12, 'Renewed each year after the annual inspection and test.');
    for (let i = 1; i <= (Number(p.escalators) || 0); i++) add(`Escalator ${i}: Permit to Operate`, 'BCA', 12, 'Renewed each year after the annual inspection and test.');
    add('Periodic Structural Inspection', 'BCA', 120, 'Every 10 years for residential buildings.', cycleDue(10));
    if (age > 20) add('Periodic Facade Inspection', 'BCA', 84, 'Every 7 years once a building is over 20 years old.', addMonths(todayIso, 12));
    if (p.pool) add('Pool water sample to an accredited lab', 'NEA', 1, 'Monthly sample; results by the 14th of the following month. Daily pH and disinfectant readings are logged separately.');
    add('Mosquito breeding inspection of common areas', 'NEA', 1, 'Regular check of drains, roof gutters and planters.');
    add('Building insurance renewal', 'BMSMA', 12, 'The management corporation must keep the building insured.');
    add('Annual audit of accounts', 'BMSMA', 12, 'Audited accounts are presented at the annual general meeting.');
    if (Number(p.evChargers) > 0) add('EV charger registration check', 'LTA', 12, 'Chargers must be registered and kept in a registered state.');
    return items;
  }
  function complianceStatus(item, todayIso) {
    if (!item.nextDue) return 'No date';
    const d = daysBetween(todayIso, item.nextDue);
    return d < 0 ? 'Overdue' : d <= 60 ? 'Due soon' : 'On track';
  }
  /* Mark a duty done and move its next date on by its cycle. */
  function completeCompliance(item, doneIso) {
    item.lastDone = doneIso;
    item.nextDue = addMonths(doneIso, Number(item.months) || 12);
  }

  /* ── matching bank money to units ── */
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function parseDate(v) {
    const t = String(v || '').trim();
    let m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(t))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; // day first, as Singapore banks write it
    if ((m = /^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ -](\d{4})$/.exec(t)) && MON[m[2].toLowerCase()]) return `${m[3]}-${String(MON[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return '';
  }
  function parseCsvRows(text) {
    const rows = []; let row = [], cell = '', quoted = false;
    const src = String(text || '').replace(/\r\n?/g, '\n');
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) { if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
      else if (c === '"') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(x => x.trim() !== ''));
  }
  /* Read a bank statement export. The header row says which columns hold the date, the
     description and the money in; only money coming in is kept. */
  function parseBankCsv(text) {
    const rows = parseCsvRows(text);
    const find = (cells, words) => cells.findIndex(h => words.some(w => h.includes(w)));
    let head = -1, iDate, iDesc, iCredit, iAmount, iDebit;
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const cells = rows[r].map(x => x.trim().toLowerCase());
      iDate = find(cells, ['date']); iCredit = find(cells, ['credit', 'deposit', 'money in']); iAmount = find(cells, ['amount']);
      if (iDate >= 0 && (iCredit >= 0 || iAmount >= 0)) { head = r; iDebit = find(cells, ['debit', 'withdrawal', 'money out']); iDesc = cells.map((h, i) => ['description', 'reference', 'narrative', 'details', 'particulars', 'remarks'].some(w => h.includes(w)) ? i : -1).filter(i => i >= 0); break; }
    }
    if (head < 0) return { lines: [], error: 'No header row with a date column and a credit or amount column was found.' };
    const lines = [];
    for (const row of rows.slice(head + 1)) {
      const date = parseDate(row[iDate]);
      const money = (i) => i >= 0 ? Number(String(row[i] || '').replace(/[^0-9.-]/g, '')) || 0 : 0;
      const amount = iCredit >= 0 ? money(iCredit) : (money(iDebit) > 0 ? 0 : money(iAmount));
      if (!date || !(amount > 0)) continue;
      lines.push({ date, desc: iDesc.map(i => (row[i] || '').trim()).filter(Boolean).join(' '), amount: dollars(cents(amount)) });
    }
    return { lines };
  }
  const lineKey = (l) => `${l.date}|${cents(l.amount)}|${String(l.desc).toLowerCase().replace(/\s+/g, ' ').trim()}`;
  const digits = (u) => String(u).replace(/[^0-9]/g, '');

  /* Suggest which unit each incoming line belongs to. In order of trust: an invoice number
     in the description, the unit number in the description, then an amount that equals
     exactly one unit's unpaid balance. A line that fits two units is left for a person. */
  function matchBankLines(s, lines) {
    const seen = new Set((s.bankLines || []).map(lineKey));
    const units = (s.units || []).map(u => u.unit);
    return lines.map(l => {
      if (seen.has(lineKey(l))) return { ...l, unit: null, why: 'Already imported', duplicate: true };
      seen.add(lineKey(l));
      const text = String(l.desc).toUpperCase();
      const inv = invoices(s).find(i => text.includes(i.no.toUpperCase()));
      if (inv) return { ...l, unit: inv.unit, why: `Invoice ${inv.no} in the description` };
      const flat = text.replace(/[^0-9A-Z]/g, ' ');
      const byUnit = units.filter(u => text.includes(u.toUpperCase()) || text.includes(u.replace('#', '').toUpperCase()) || new RegExp(`(^| )${digits(u)}( |$)`).test(flat));
      if (byUnit.length === 1) return { ...l, unit: byUnit[0], why: 'Unit number in the description' };
      const byAmount = units.filter(u => cents(unitBalance(s, u)) === cents(l.amount));
      if (byAmount.length === 1) return { ...l, unit: byAmount[0], why: 'Amount equals this unit\'s unpaid balance' };
      return { ...l, unit: null, why: byUnit.length > 1 || byAmount.length > 1 ? 'Fits more than one unit' : 'No unit recognised' };
    });
  }
  /* Record the lines a person has confirmed. Each becomes a receipt against its unit. */
  function applyBankLines(s, matches, makeId) {
    s.bankLines = s.bankLines || [];
    let posted = 0;
    for (const m of matches) {
      if (m.duplicate) continue;
      const line = { id: makeId('bl'), date: m.date, desc: m.desc, amount: m.amount, unit: m.unit || '', status: m.unit ? 'Matched' : 'Unmatched', why: m.why || '' };
      if (m.unit) { line.receiptId = allocateReceipt(s, m.unit, m.amount, { date: m.date, method: 'Bank transfer', ref: String(m.desc).slice(0, 60) }, makeId).id; posted++; }
      s.bankLines.unshift(line);
    }
    return posted;
  }
  function assignBankLine(s, lineId, unit, makeId) {
    const line = (s.bankLines || []).find(x => x.id === lineId);
    if (!line || line.status === 'Matched') return false;
    line.unit = unit; line.status = 'Matched'; line.why = 'Assigned by hand';
    line.receiptId = allocateReceipt(s, unit, line.amount, { date: line.date, method: 'Bank transfer', ref: String(line.desc).slice(0, 60) }, makeId).id;
    return true;
  }
  /* Units that pay by GIRO and owe something: the list a bank collection file is made from. */
  function giroCollection(s) {
    return (s.units || []).filter(u => u.giro && unitBalance(s, u.unit) > 0).map(u => ({ unit: u.unit, owner: u.owner, amount: unitBalance(s, u.unit), reference: `GIRO ${u.unit}` }));
  }
  const toCsv = (rows) => rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)).join(',')).join('\n');

  /* ── deposits ── */
  const depositsHeld = (s) => dollars((s.deposits || []).filter(d => d.status === 'Held').reduce((a, d) => a + cents(d.amount), 0));
  /* Bookings and approved renovations that carry a deposit but have none recorded yet. */
  function depositsToCollect(s) {
    const rules = s.depositRules || {}, have = new Set((s.deposits || []).map(d => d.refId));
    const out = [];
    for (const b of s.bookings || []) {
      const fac = Object.keys(rules.facilities || {}).find(name => b.facility && b.facility.indexOf(name.split(' ')[0]) === 0 && Number(rules.facilities[name]) > 0);
      if (fac && !have.has(b.id)) out.push({ refId: b.id, unit: b.unit, kind: 'Facility booking', desc: `${b.facility} on ${b.date}`, amount: Number(rules.facilities[fac]) });
    }
    if (Number(rules.renovation) > 0) for (const r of s.renovationRequests || []) {
      if (r.status === 'Approved' && !have.has(r.id)) out.push({ refId: r.id, unit: r.unit, kind: 'Renovation', desc: r.workDescription || 'Renovation works', amount: Number(rules.renovation) });
    }
    return out;
  }
  function settleDeposit(d, deduction, note, todayIso) {
    const take = Math.min(cents(d.amount), Math.max(0, cents(deduction)));
    d.deduction = dollars(take); d.refunded = dollars(cents(d.amount) - take);
    d.status = take >= cents(d.amount) ? 'Forfeited' : 'Refunded'; d.settledOn = todayIso; d.note = note || '';
  }

  /* ── response-time targets on work orders ── */
  const DEFAULT_SLA = { High: 4, Medium: 24, Low: 72 };
  function slaState(s, t, nowIso) {
    const hours = Number({ ...DEFAULT_SLA, ...(s.slaHours || {}) }[t.priority]) || 24;
    if (!t.createdAt) return { hours, label: t.status === 'Resolved' ? 'Resolved' : `Target ${hours}h`, breached: false };
    const due = Date.parse(t.createdAt) + hours * 3600000;
    const end = t.status === 'Resolved' ? Date.parse(t.resolvedAt || nowIso) : Date.parse(nowIso);
    const left = Math.round((due - end) / 3600000 * 10) / 10;
    if (t.status === 'Resolved') return { hours, label: left >= 0 ? `Resolved within the ${hours}h target` : `Resolved ${-left}h over the ${hours}h target`, breached: left < 0 };
    return { hours, label: left >= 0 ? `${left}h left of ${hours}h` : `${-left}h over the ${hours}h target`, breached: left < 0 };
  }

  /* ── personal data ── */
  const DEFAULT_PRIVACY = { visitorRetentionDays: 90, collectId: false, idReason: '' };
  const privacyOf = (s) => ({ ...DEFAULT_PRIVACY, ...(s.privacy || {}) });
  /* Keep only the last 4 characters of an identity number. */
  const maskId = (id) => { const t = String(id || '').replace(/\s+/g, '').toUpperCase(); return t ? '•••••' + t.slice(-4) : ''; };
  /* Drop visitor passes and gate log lines older than the retention period. Passes still
     open and log lines with no date on them are left alone. Returns how many went. */
  function purgeOld(s, todayIso) {
    const days = Number(privacyOf(s).visitorRetentionDays);
    if (!(days > 0)) return 0;
    const cutOff = dateNum(addDays(todayIso, -days));
    const before = (s.guests || []).length + (s.accessLog || []).length;
    s.guests = (s.guests || []).filter(g => !(g.validTo && dateNum(g.validTo) < cutOff));
    s.accessLog = (s.accessLog || []).filter(l => !(l.date && dateNum(l.date) < cutOff));
    return before - s.guests.length - s.accessLog.length;
  }

  /* ── one property in a few numbers, for the head-office view ── */
  function propertySummary(s, todayIso) {
    const comp = (s.complianceItems || []).map(i => complianceStatus(i, todayIso));
    return {
      unitsOnRecord: (s.units || []).length,
      overdue: totalOverdue(s, todayIso),
      unitsInArrears: ageing(s, todayIso).filter(r => r.overdue > 0).length,
      openDefects: (s.maintenanceTickets || []).filter(t => t.status !== 'Resolved').length,
      pendingApprovals: (s.pendingApprovals || []).length + (s.pendingTenants || []).length + (s.renovationRequests || []).filter(r => r.status === 'Pending review').length,
      complianceOverdue: comp.filter(c => c === 'Overdue').length,
      complianceDueSoon: comp.filter(c => c === 'Due soon').length,
      contractsExpiring: (s.vendors || []).filter(v => v.contractExpiry && daysBetween(todayIso, v.contractExpiry) <= 60).length,
      openFeedback: (s.feedback || []).filter(f => f.status !== 'Resolved').length,
      depositsHeld: depositsHeld(s),
      openIncidents: (s.incidents || []).filter(i => i.status !== 'Closed').length,
      plannedOverdue: (s.pmSchedules || []).filter(i => complianceStatus(i, todayIso) === 'Overdue').length,
      unmatchedBankLines: (s.bankLines || []).filter(l => l.status === 'Unmatched').length,
    };
  }

  global.MXStrata = {
    addDays, addMonths, daysBetween, quarterLabel, quarterStart, ledgerOf, DEFAULT_LEDGER,
    invoiceTotal, outstanding, levyFor, runLevy, accruedInterest, allocateReceipt, unitBalance, ageing, totalOverdue, fundBalances,
    totalShare, shareOf, eligibleToVote, noticeDays, noticeDeadline, proxyCap, quorum, proxyBreaches, motionResult,
    complianceTemplate, complianceStatus, completeCompliance, propertySummary,
    parseDate, parseBankCsv, matchBankLines, applyBankLines, assignBankLine, giroCollection, toCsv,
    depositsHeld, depositsToCollect, settleDeposit, DEFAULT_SLA, slaState, DEFAULT_PRIVACY, privacyOf, maskId, purgeOld,
  };
})(typeof window !== 'undefined' ? window : globalThis);
