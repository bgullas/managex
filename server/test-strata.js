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

console.log('All strata rule checks passed.');
