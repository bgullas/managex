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

console.log('All strata rule checks passed.');
