/* Checks the strata rules against figures worked out by hand. Run with: node server/test-strata.js */
const assert = require('assert');
require('../assets/strata-core.js');
const X = globalThis.MXStrata;
let n = 0; const id = (p) => `${p}${++n}`;

const s = {
  ledger: { mgmtRate: 110, sinkRate: 30, gstRegistered: true, gstRate: 9, interestRate: 10, dueDays: 30, openingMgmt: 1000, openingSink: 5000 },
  units: [{ unit: '#01', shareValue: 6 }, { unit: '#02', shareValue: 5 }, { unit: '#03', shareValue: 7 }, { unit: '#04', shareValue: 6 }, { unit: '#05', shareValue: 5 }, { unit: '#06', shareValue: 0 }],
};
// 6 shares: management 110 x 6 x 3 = 1,980; sinking 30 x 6 x 3 = 540; GST 9% of 2,520 = 226.80.
assert.deepStrictEqual(X.levyFor(s, s.units[0]), { mgmt: 1980, sink: 540, gst: 226.8, total: 2746.8 });
let added = X.runLevy(s, '2026-01-01', id);
assert.strictEqual(added.length, 5, 'a unit with no share value is not billed');
assert.strictEqual(added[0].period, 'Q1 2026'); assert.strictEqual(added[0].due, '2026-01-31');
assert.strictEqual(X.runLevy(s, '2026-02-15', id).length, 0, 'the same quarter is not billed twice');
X.runLevy(s, '2026-04-01', id);
assert.strictEqual(s.levyInvoices.length, 10);

// 73 days late on 2,746.80 at 10% a year = 2,746.80 x 0.10 x 73 / 365 = 54.94.
const inv1 = s.levyInvoices.find(i => i.unit === '#01' && i.period === 'Q1 2026');
assert.strictEqual(X.accruedInterest(s, inv1, '2026-04-14'), 54.94);
assert.strictEqual(X.accruedInterest(s, inv1, '2026-01-31'), 0, 'no interest on the due date itself');

// 3,000 against two invoices of 2,746.80: the older is cleared, 253.20 goes to the newer.
const r = X.allocateReceipt(s, '#01', 3000, { date: '2026-04-20', ref: 'T1' }, id);
assert.deepStrictEqual(r.applied.map(a => a.amount), [2746.8, 253.2]);
assert.strictEqual(r.credit, 0);
assert.strictEqual(X.unitBalance(s, '#01'), 2493.6);
// Overpaying leaves a credit.
X.allocateReceipt(s, '#02', 5000, { date: '2026-04-20' }, id); // owes 2 x 2,289 = 4,578
assert.strictEqual(X.unitBalance(s, '#02'), -422);

// Ageing on 20 Jun 2026: Q1 was due 31 Jan (140 days, over 90), Q2 due 1 May (50 days, 31 to 60).
const ag = X.ageing(s, '2026-06-20');
const a3 = ag.find(x => x.unit === '#03'); // 7 shares: 3,204.60 a quarter
assert.strictEqual(a3.over90, 3204.6); assert.strictEqual(a3.d60, 3204.6); assert.strictEqual(a3.overdue, 6409.2);
assert.strictEqual(ag.find(x => x.unit === '#01').d60, 2493.6);
assert.ok(!ag.some(x => x.unit === '#02'), 'a unit in credit is not in arrears');

// Funds: receipts are 3,000 and 4,578 applied (422 credit sits outside the funds).
// Applied 7,578 splits 1,980 : 540 : 226.80 → management 5,954.14, sinking 1,623.86 less GST share.
const f = X.fundBalances(s);
const applied = 3000 + 4578;
assert.strictEqual(Math.round((f.mgmt - 1000 + f.sink - 5000 + f.gstCollected) * 100) / 100, applied, 'every cent received lands in a fund or in GST');
assert.strictEqual(f.gstCollected, Math.round(applied * 226.8 / 2746.8 * 100) / 100);
s.fundExpenses = [{ fund: 'Sinking', amount: 1200 }, { fund: 'Management', amount: 300 }];
const f2 = X.fundBalances(s);
assert.strictEqual(Math.round((f.sink - f2.sink) * 100), 120000); assert.strictEqual(Math.round((f.mgmt - f2.mgmt) * 100), 30000);

// Meeting on 30 Jun 2026: cut-off 27 Jun. #02 is paid up; #01 still owes Q2; others owe both.
const m = { date: '2026-06-30', attendance: { '#01': { inPerson: true }, '#02': { inPerson: true } }, motions: [] };
assert.strictEqual(X.eligibleToVote(s, '#02', m.date), true);
assert.strictEqual(X.eligibleToVote(s, '#01', m.date), false);
assert.strictEqual(X.eligibleToVote(s, '#01', '2026-05-03'), true, 'Q2 was not yet due 3 days before a 3 May meeting');
let qm = X.quorum(s, m);
assert.strictEqual(qm.total, 29); assert.strictEqual(qm.present, 5); assert.strictEqual(qm.met, false, '5 of 29 is 17.2%');
// Clear everyone, then 11 of 29 = 37.9%.
for (const u of ['#01', '#03', '#04', '#05']) X.allocateReceipt(s, u, 99999, { date: '2026-06-21' }, id);
qm = X.quorum(s, m);
assert.strictEqual(qm.present, 11); assert.strictEqual(qm.pct, 37.9); assert.strictEqual(qm.met, true);

// For 6 + 7 = 13, against 5: 72.2% of votes cast. Ordinary carried, special not (needs 75%).
const votes = { '#01': 'for', '#03': 'for', '#02': 'against', '#04': 'abstain' };
const ord = X.motionResult(s, m, { resolutionType: 'Ordinary resolution', votes });
const spec = X.motionResult(s, m, { resolutionType: 'Special resolution', votes });
assert.strictEqual(ord.pctFor, 72.2); assert.strictEqual(ord.carried, true); assert.strictEqual(spec.carried, false);
assert.strictEqual(X.motionResult(s, m, { resolutionType: 'Special resolution', votes: { '#01': 'for', '#03': 'for', '#04': 'for', '#02': 'against' } }).carried, true, '19 of 24 is 79.2%');
assert.strictEqual(X.motionResult(s, m, { resolutionType: 'Special resolution', votes: { '#01': 'for', '#03': 'for', '#04': 'for', '#02': 'against', '#05': 'against' } }).carried, false, '19 of 29 is 65.5%');

// Notice: 14 days, or 21 with a special resolution. Proxy cap: 2% of lots or 2, whichever is more.
assert.strictEqual(X.noticeDeadline({ date: '2026-06-30', motions: [{ resolutionType: 'Ordinary resolution' }] }), '2026-06-16');
assert.strictEqual(X.noticeDeadline({ date: '2026-06-30', motions: [{ resolutionType: 'Special resolution' }] }), '2026-06-09');
assert.strictEqual(X.proxyCap(312), 6); assert.strictEqual(X.proxyCap(40), 2);
assert.deepStrictEqual(X.proxyBreaches({ attendance: { a: { proxy: 'Tan' }, b: { proxy: 'Tan' }, c: { proxy: 'Tan' }, d: { proxy: 'Lee' } } }, 40), [{ name: 'Tan', units: 3, cap: 2 }]);

// Calendar.
assert.strictEqual(X.addMonths('2025-01-31', 1), '2025-02-28');
const t = X.complianceTemplate({ over24m: true, fireSystem: true, lifts: 2, pool: true, yearBuilt: 2002, evChargers: 0 }, '2026-12-25');
assert.ok(t.some(i => i.name === 'Fire Certificate renewal') && t.filter(i => /^Lift/.test(i.name)).length === 2);
assert.ok(t.some(i => i.name === 'Periodic Facade Inspection'), 'over 20 years old');
assert.strictEqual(t.find(i => i.name === 'Periodic Structural Inspection').nextDue, '2032-12-31', '2002 + 10 + 10 + 10');
assert.ok(!X.complianceTemplate({ yearBuilt: 2015 }, '2026-12-25').some(i => /Facade|Fire|Lift|Pool/.test(i.name)));
assert.strictEqual(X.complianceStatus({ nextDue: '2026-12-24' }, '2026-12-25'), 'Overdue');
assert.strictEqual(X.complianceStatus({ nextDue: '2027-02-23' }, '2026-12-25'), 'Due soon');
assert.strictEqual(X.complianceStatus({ nextDue: '2027-02-24' }, '2026-12-25'), 'On track');
const item = { months: 12 }; X.completeCompliance(item, '2026-12-25'); assert.strictEqual(item.nextDue, '2027-12-25');

// ── Bank statement matching ──
const b = {
  units: [{ unit: '#02-14', owner: 'A', shareValue: 6, giro: true }, { unit: '#04-22', owner: 'B', shareValue: 5 }, { unit: '#11-03', owner: 'C', shareValue: 6 }, { unit: '#12-17', owner: 'D', shareValue: 5 }],
  ledger: { mgmtRate: 100, sinkRate: 0 },
};
X.runLevy(b, '2026-10-01', id); // 1,800 / 1,500 / 1,800 / 1,500
const csv = `Account 123-456,,,
Transaction Date,Description,Debit,Credit
05/11/2026,"PAYNOW FROM TAN, A LV-Q4-2026-0214",,"1,800.00"
06 Nov 2026,FAST TRANSFER UNIT 04-22 MGMT FEE,,1500
2026-11-07,GIRO PAYMENT 1103,,500.00
08/11/2026,BANK CHARGES,12.00,
09/11/2026,TRF FROM UNKNOWN,,1500.00
10/11/2026,TRF FROM SOMEONE,,321.00
`;
const parsed = X.parseBankCsv(csv);
assert.deepStrictEqual(parsed.lines.map(l => [l.date, l.amount]), [['2026-11-05', 1800], ['2026-11-06', 1500], ['2026-11-07', 500], ['2026-11-09', 1500], ['2026-11-10', 321]], 'money out is skipped; three date styles are read');
let mt = X.matchBankLines(b, parsed.lines);
assert.deepStrictEqual(mt.map(x => x.unit), ['#02-14', '#04-22', '#11-03', null, null]);
assert.ok(/Invoice/.test(mt[0].why) && /Unit number/.test(mt[1].why));
assert.strictEqual(mt[3].why, 'Fits more than one unit', '1,500 is owed by two units, so nobody is guessed');
assert.strictEqual(X.applyBankLines(b, mt, id), 3);
assert.strictEqual(X.unitBalance(b, '#02-14'), 0); assert.strictEqual(X.unitBalance(b, '#11-03'), 1300);
assert.strictEqual(b.bankLines.filter(l => l.status === 'Unmatched').length, 2);
// Importing the same file again posts nothing.
mt = X.matchBankLines(b, X.parseBankCsv(csv).lines);
assert.ok(mt.every(x => x.duplicate)); assert.strictEqual(X.applyBankLines(b, mt, id), 0);
// After #04-22 paid, 1,500 now equals only #12-17's balance; assign the held line by hand.
const held = b.bankLines.find(l => l.amount === 1500 && l.status === 'Unmatched');
assert.strictEqual(X.matchBankLines(b, [{ date: '2026-11-20', desc: 'TRF', amount: 1500 }])[0].unit, '#12-17');
assert.strictEqual(X.assignBankLine(b, held.id, '#12-17', id), true);
assert.strictEqual(X.unitBalance(b, '#12-17'), 0);
assert.strictEqual(X.assignBankLine(b, held.id, '#11-03', id), false, 'a matched line cannot be posted twice');
assert.strictEqual(X.parseBankCsv('a,b\n1,2').error.startsWith('No header'), true);
assert.strictEqual(X.parseDate('3/1/2027'), '2027-01-03', 'day first');
// GIRO list: only units flagged for GIRO that owe something.
X.runLevy(b, '2027-01-01', id);
assert.deepStrictEqual(X.giroCollection(b).map(g => [g.unit, g.amount]), [['#02-14', 1800]]);
assert.strictEqual(X.toCsv([['a', 'b,c', 'd"e']]), 'a,"b,c","d""e"');

// ── Deposits ──
const d = { depositRules: { renovation: 1000, facilities: { 'Function Room A': 200, 'Gymnasium': 0 } },
  bookings: [{ id: 'b1', unit: '#02-14', facility: 'Function Room A', date: '2026-12-30' }, { id: 'b2', unit: '#02-14', facility: 'Gymnasium', date: '2026-12-30' }],
  renovationRequests: [{ id: 'r1', unit: '#04-22', status: 'Approved', workDescription: 'Kitchen' }, { id: 'r2', unit: '#11-03', status: 'Pending review' }],
  deposits: [] };
assert.deepStrictEqual(X.depositsToCollect(d).map(x => [x.refId, x.amount]), [['b1', 200], ['r1', 1000]]);
d.deposits.push({ id: 'd1', refId: 'r1', unit: '#04-22', amount: 1000, status: 'Held' }, { id: 'd2', refId: 'b1', unit: '#02-14', amount: 200, status: 'Held' });
assert.strictEqual(X.depositsToCollect(d).length, 0); assert.strictEqual(X.depositsHeld(d), 1200);
X.settleDeposit(d.deposits[0], 150, 'Lift lobby tile chipped', '2027-01-10');
assert.deepStrictEqual([d.deposits[0].status, d.deposits[0].refunded, d.deposits[0].deduction], ['Refunded', 850, 150]);
X.settleDeposit(d.deposits[1], 999, '', '2027-01-10');
assert.deepStrictEqual([d.deposits[1].status, d.deposits[1].refunded], ['Forfeited', 0]);
assert.strictEqual(X.depositsHeld(d), 0);

// ── Response-time targets ──
const tk = { priority: 'High', status: 'Open', createdAt: '2026-12-25T02:00:00.000Z' };
assert.deepStrictEqual([X.slaState({}, tk, '2026-12-25T05:00:00.000Z').label, X.slaState({}, tk, '2026-12-25T05:00:00.000Z').breached], ['1h left of 4h', false]);
assert.deepStrictEqual([X.slaState({}, tk, '2026-12-25T08:30:00.000Z').label, X.slaState({}, tk, '2026-12-25T08:30:00.000Z').breached], ['2.5h over the 4h target', true]);
assert.strictEqual(X.slaState({ slaHours: { High: 8 } }, tk, '2026-12-25T08:30:00.000Z').breached, false, 'the property can set its own targets');
assert.strictEqual(X.slaState({}, { ...tk, status: 'Resolved', resolvedAt: '2026-12-25T03:00:00.000Z' }, '2026-12-30T00:00:00.000Z').label, 'Resolved within the 4h target');
assert.strictEqual(X.slaState({}, { priority: 'Low', status: 'Open' }, '2026-12-25T00:00:00Z').label, 'Target 72h');

// ── Personal data ──
assert.strictEqual(X.maskId('s1234567a'), '•••••567A');
const pv = { privacy: { visitorRetentionDays: 30 },
  guests: [{ id: 1, validTo: '2026-11-01T10:00' }, { id: 2, validTo: '2026-12-20T10:00' }, { id: 3 }],
  accessLog: [{ date: '2026-11-01' }, { date: '2026-12-24' }, { time: '9am' }] };
assert.strictEqual(X.purgeOld(pv, '2026-12-25'), 2);
assert.deepStrictEqual(pv.guests.map(g => g.id), [2, 3]); assert.strictEqual(pv.accessLog.length, 2);
assert.strictEqual(X.purgeOld({ privacy: { visitorRetentionDays: 0 }, guests: [{ validTo: '2000-01-01' }] }, '2026-12-25'), 0, '0 means keep');

// ── Facility closures ──
const fac = { name: 'Tennis Court', status: 'Active', closures: [{ id: 'c1', from: '2027-01-10', to: '2027-01-12', reason: 'Resurfacing' }, { id: 'c2', from: '2027-03-01', to: '', reason: 'Lights' }] };
assert.strictEqual(X.facilityClosure(fac, '2027-01-09'), null);
assert.strictEqual(X.facilityClosure(fac, '2027-01-10').reason, 'Resurfacing');
assert.strictEqual(X.facilityClosure(fac, '2027-01-12').to, '2027-01-12');
assert.strictEqual(X.facilityClosure(fac, '2027-01-13'), null);
assert.strictEqual(X.facilityClosure(fac, '2027-06-01').reason, 'Lights', 'a closure with no end date runs until it is reopened');
assert.strictEqual(X.facilityClosure({ status: 'Maintenance' }, '2027-01-01').reason, 'Maintenance');
assert.strictEqual(X.facilityClosure({ status: 'Closed' }, '2027-01-01').reason, 'Not in use');
assert.deepStrictEqual(X.upcomingClosures(fac, '2027-02-01').map(c => c.id), ['c2']);
assert.strictEqual(X.facilityFor({ facilities: [{ name: 'Tennis Court A–D' }, { name: 'Gymnasium' }] }, 'Tennis Court B').name, 'Tennis Court A–D');

// ── Financial year, budget, audit pack ──
assert.deepStrictEqual(X.fyOf('2026-12-25', 1), { start: '2026-01-01', end: '2026-12-31', label: 'FY 2026' });
assert.deepStrictEqual(X.fyOf('2026-03-15', 4), { start: '2025-04-01', end: '2026-03-31', label: 'FY 2025/26' });
assert.strictEqual(X.fyOf('2026-04-01', 4).label, 'FY 2026/27');
const a = { ledger: { mgmtRate: 100, sinkRate: 20, openingMgmt: 1000, openingSink: 5000 },
  units: [{ unit: 'A', owner: 'Ann', shareValue: 6 }, { unit: 'B', owner: 'Ben', shareValue: 4 }] };
X.runLevy(a, '2026-01-01', id); X.runLevy(a, '2026-04-01', id); // A: 1,800 + 360 = 2,160 a quarter; B: 1,200 + 240 = 1,440
X.allocateReceipt(a, 'A', 2160, { date: '2026-02-10' }, id);
X.allocateReceipt(a, 'B', 1000, { date: '2026-03-01' }, id);
X.allocateReceipt(a, 'A', 2160, { date: '2027-01-05' }, id); // next year
a.fundExpenses = [
  { date: '2026-03-15', fund: 'Management', category: 'Cleaning', payee: 'CleanCo', amount: 500 },
  { date: '2026-06-01', fund: 'Sinking', category: 'Repainting', payee: 'Paint', amount: 300 },
  { date: '2026-05-05', fund: 'Management', category: 'Misc', payee: 'Shop', amount: 50 },
  { date: '2027-02-01', fund: 'Management', category: 'Cleaning', payee: 'CleanCo', amount: 200 }, // next year
];
a.budgets = [{ id: 'bg', fyStart: '2026-01-01', lines: [{ id: 'l1', fund: 'Management', category: 'Cleaning', amount: 2000 }, { id: 'l2', fund: 'Management', category: 'Security', amount: 3000 }, { id: 'l3', fund: 'Sinking', category: 'Repainting', amount: 1000 }] }];
const fy26 = X.fyOf('2026-07-01', 1);
const br = X.budgetReport(a, fy26);
assert.deepStrictEqual(br.lines.map(l => [l.category, l.actual, l.left, l.pct]), [['Cleaning', 500, 1500, 25], ['Security', 0, 3000, 0], ['Repainting', 300, 700, 30]]);
assert.deepStrictEqual(br.unbudgeted, [{ fund: 'Management', category: 'misc', actual: 50 }]);
assert.deepStrictEqual(br.totals, { Management: { budget: 5000, actual: 550 }, Sinking: { budget: 1000, actual: 300 } });
assert.deepStrictEqual(br.suggestedRates, { mgmt: 41.67, sink: 8.33 }, '5,000 / 10 shares / 12 months; 1,000 / 10 / 12');
a.fundExpenses.push({ date: '2026-07-01', fund: 'Sinking', category: 'repainting', payee: 'Paint', amount: 900 });
assert.strictEqual(X.budgetReport(a, fy26).lines[2].over, true, '1,200 spent against 1,000');
a.fundExpenses.pop();
// Audit pack for FY 2026. B's 1,000 on a 1,440 invoice splits 833.33 management, 166.67 sinking.
const ap = X.auditPack(a, fy26);
assert.deepStrictEqual([ap.management.opening, ap.management.invoiced, ap.management.received, ap.management.paidOut, ap.management.closing], [1000, 6000, 2633.33, 550, 3083.33]);
assert.deepStrictEqual([ap.sinking.opening, ap.sinking.invoiced, ap.sinking.received, ap.sinking.paidOut, ap.sinking.closing], [5000, 1200, 526.67, 300, 5226.67]);
assert.deepStrictEqual(ap.receivables, [{ unit: 'A', owner: 'Ann', amount: 2160 }, { unit: 'B', owner: 'Ben', amount: 1880 }]);
assert.strictEqual(ap.receivablesTotal, 4040);
assert.strictEqual(ap.receipts.length, 2); assert.strictEqual(ap.expenses.length, 3);
assert.deepStrictEqual(ap.management.byCategory, [{ category: 'Cleaning', amount: 500 }, { category: 'Misc', amount: 50 }]);
// Next year opens where this one closed, and the all-time balance agrees with the dated one.
const ap27 = X.auditPack(a, X.fyOf('2027-06-01', 1));
assert.strictEqual(ap27.management.opening, 3083.33); assert.strictEqual(ap27.sinking.opening, 5226.67);
assert.deepStrictEqual(X.fundBalancesAsAt(a, '2099-01-01'), X.fundBalances(a));
assert.strictEqual(X.fundBalances(a).mgmt, 4683.33);
// An amount marked paid with no receipt behind it counts from the invoice's issue date.
assert.strictEqual(X.paidAsAt({ receipts: [] }, { id: 'x', issued: '2026-04-01', paid: 100 }, '2026-03-31'), 0);
assert.strictEqual(X.paidAsAt({ receipts: [] }, { id: 'x', issued: '2026-04-01', paid: 100 }, '2026-04-01'), 10000);

// ── InvoiceNow file ──
const sup = { legalName: 'MCST Plan No. 1234 & Co', uen: 'T08MC1234A', gstRegNo: 'M90312345X', street: '1 Bishan St', postal: '570001', peppolId: '0195:SGUENT08MC1234A' };
const gs = { ledger: { gstRegistered: true, gstRate: 9 } };
const invx = { no: 'LV-Q1-2026-0214', unit: '#02-14', period: 'Q1 2026', issued: '2026-01-01', due: '2026-01-31', mgmt: 1980, sink: 540, gst: 226.8, interest: 12, paid: 0 };
const doc = X.buildPintInvoice(gs, invx, sup, { name: 'Tan <Ah> Kow', street: '#02-14 Riviera' });
assert.ok(doc.includes('<cbc:CustomizationID>urn:peppol:pint:billing-1@sg-1</cbc:CustomizationID>'));
assert.ok(doc.includes('<cbc:EndpointID schemeID="0195">SGUENT08MC1234A</cbc:EndpointID>'));
assert.ok(doc.includes('MCST Plan No. 1234 &amp; Co') && doc.includes('Tan &lt;Ah&gt; Kow'), 'names are escaped');
assert.ok(doc.includes('<cbc:TaxableAmount currencyID="SGD">2520.00</cbc:TaxableAmount>') && doc.includes('<cbc:TaxAmount currencyID="SGD">226.80</cbc:TaxAmount>'));
assert.ok(doc.includes('<cbc:PayableAmount currencyID="SGD">2746.80</cbc:PayableAmount>'), 'late interest is not part of the e-invoice');
assert.ok(doc.includes('<cbc:ID>SR</cbc:ID><cbc:Percent>9</cbc:Percent>') && doc.includes('M90312345X'));
assert.strictEqual((doc.match(/<cac:InvoiceLine>/g) || []).length, 2);
const ng = X.buildPintInvoice({ ledger: { gstRegistered: false } }, { ...invx, gst: 0 }, sup, { name: 'B', street: 'x' });
assert.ok(ng.includes('<cbc:ID>NG</cbc:ID><cbc:Percent>0</cbc:Percent>') && !ng.includes('PartyTaxScheme') && ng.includes('<cbc:PayableAmount currencyID="SGD">2520.00</cbc:PayableAmount>'), 'not GST-registered: code NG, no GST number, no tax');
assert.deepStrictEqual(X.einvoiceProblems(gs, { legalName: 'X' }), ['its UEN', 'its address and postal code', 'its GST registration number']);
assert.deepStrictEqual(X.einvoiceProblems(gs, sup), []);
// The zip opens with the system's own unzip and the XML is well formed.
const fs2 = require('fs'), os2 = require('os'), path2 = require('path'), cp = require('child_process');
const tmp = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'mxzip-'));
fs2.writeFileSync(path2.join(tmp, 't.zip'), X.zipStore([{ name: 'a/one.xml', content: doc }, { name: 'two.csv', content: 'x,y\n1,2\n' }]));
assert.ok(/No errors detected/.test(cp.execFileSync('unzip', ['-t', path2.join(tmp, 't.zip')]).toString()));
cp.execFileSync('unzip', ['-q', path2.join(tmp, 't.zip'), '-d', tmp]);
assert.strictEqual(fs2.readFileSync(path2.join(tmp, 'a/one.xml'), 'utf8'), doc);
cp.execFileSync('xmllint', ['--noout', path2.join(tmp, 'a/one.xml')]);
fs2.rmSync(tmp, { recursive: true, force: true });
assert.strictEqual(X.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);

// ── Towers and blocks ──
assert.strictEqual(X.blockLabel({ kind: 'Block', name: '511' }), 'Blk 511'); assert.strictEqual(X.blockLabel({ kind: 'Tower', name: 'A' }), 'Tower A');
assert.strictEqual(X.unitKey({ blocks: [{}, {}] }, 'Blk 511', ' #01-80 '), 'Blk 511 #01-80');
assert.strictEqual(X.unitKey({ blocks: [{}] }, 'Tower A', '#01-80'), '#01-80', 'one building: the number alone is enough');
const u1 = { unit: '#02-14', block: 'Tower A' };
assert.deepStrictEqual(['All', 'Tower A', 'Tower B', '#02-14', '#09-09'].map(to => !!X.noticeFor({ audience: to }, u1)), [true, true, false, true, false]);

// ── Moving in and out ──
const mv = { units: [{ unit: 'A1', block: 'Tower A' }, { unit: 'A2', block: 'Tower A' }, { unit: 'B1', block: 'Tower B' }], depositRules: { moving: 300 }, deposits: [],
  moveRequests: [{ id: 'm1', unit: 'A1', kind: 'Move in', date: '2027-01-10', window: 'Morning', status: 'Approved' }, { id: 'm2', unit: 'A2', kind: 'Move out', date: '2027-01-10', window: 'Morning', status: 'Approved' },
    { id: 'm3', unit: 'B1', kind: 'Move in', date: '2027-01-10', window: 'Morning', status: 'Approved' }, { id: 'm4', unit: 'A2', kind: 'Move in', date: '2027-01-10', window: 'Morning', status: 'Pending review' }, { id: 'm5', unit: 'A1', kind: 'Move out', date: '2027-03-01', window: 'Morning', status: 'Approved' }] };
assert.deepStrictEqual(X.moveClashes(mv, mv.moveRequests[0]).map(x => x.id), ['m2'], 'same building, same day and time; another tower or a pending request does not clash');
assert.deepStrictEqual(X.movesAhead(mv, '2027-01-05').map(x => x.id), ['m1', 'm2', 'm3'], 'approved, within a fortnight');
assert.deepStrictEqual(X.depositsToCollect(mv).map(x => [x.refId, x.amount]), [['m1', 300], ['m2', 300], ['m3', 300], ['m5', 300]]);

console.log('All strata rule checks passed.');
