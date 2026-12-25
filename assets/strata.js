/* MA portal pages for the strata ledger, arrears, general meetings and the statutory
   calendar. The sums and rules live in strata-core.js; this file only draws and records.
   Helpers openModal, closeModal and emptyState come from index.html. */
(function (global) {
  const X = global.MXStrata;
  const $ = (id) => document.getElementById(id);
  const money = (n) => (n < 0 ? '-$' : '$') + Math.abs(Number(n) || 0).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (id) => Number($(id).value) || 0;
  const today = () => MX.today();
  const state = () => MX.get();
  const lots = () => { const pf = state().platform; const p = pf.properties.find(x => x.id === pf.currentPropertyId); return (p && p.units) || state().units.length; };
  const ok = (msg) => MXUtil.toast(msg, 'success');
  const err = (msg) => MXUtil.toast(msg, 'error');
  const letterhead = () => { const pf = state().platform; const p = pf.properties.find(x => x.id === pf.currentPropertyId) || { name: 'The Management Corporation', address: '' }; return `<p><strong>${p.name}</strong><br>${p.address}</p>`; };

  /* ───────────── Strata ledger ───────────── */
  function renderLedger() {
    const root = $('ledger-root'); if (!root) return;
    const s = state(), L = X.ledgerOf(s), f = X.fundBalances(s);
    const invs = (s.levyInvoices || []).slice().sort((a, b) => b.issued.localeCompare(a.issued) || a.unit.localeCompare(b.unit));
    const owed = invs.reduce((a, i) => a + Math.max(0, X.outstanding(i)), 0);
    const period = X.quarterLabel(today());
    const billed = invs.filter(i => i.period === period).length;
    const billable = s.units.filter(u => Number(u.shareValue) > 0).length;
    root.innerHTML = `
      <div class="grid4" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Management fund</div><div class="kpi-value" style="font-size:20px">${money(f.mgmt)}</div><div class="kpi-sub">Day-to-day running</div></div>
        <div class="kpi"><div class="kpi-label">Sinking fund</div><div class="kpi-value" style="font-size:20px">${money(f.sink)}</div><div class="kpi-sub">Major repairs and replacement</div></div>
        <div class="kpi"><div class="kpi-label">GST collected</div><div class="kpi-value" style="font-size:20px">${money(f.gstCollected)}</div><div class="kpi-sub">${L.gstRegistered ? 'Owed to IRAS, in neither fund' : 'Not GST-registered'}</div></div>
        <div class="kpi"><div class="kpi-label">Contributions unpaid</div><div class="kpi-value" style="font-size:20px;color:${owed > 0 ? 'var(--mx-amber)' : 'var(--mx-white)'}">${money(owed)}</div><div class="kpi-sub">${money(X.totalOverdue(s, today()))} past due</div></div>
      </div>

      <div class="card" style="margin-bottom:14px">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-file-invoice"></i> ${period} contributions</span>
          <button class="btn btn-sm btn-primary" onclick="raiseQuarterLevy()" ${billed >= billable || !billable ? 'disabled' : ''}><i class="ti ti-plus"></i> Raise ${period} contributions</button></div>
        <p style="color:var(--mx-secondary);font-size:12.5px">${billable ? `${billed} of ${billable} units with a share value have been invoiced for ${period}. Each unit pays its share value × the monthly rate × 3 months${L.gstRegistered ? `, plus ${L.gstRate}% GST` : ''}; payment is due ${L.dueDays} days after issue.` : 'Give the units a share value below before raising contributions.'}</p>
      </div>

      <div class="grid2" style="margin-bottom:14px">
        <div class="card">
          <div class="card-title"><i class="ti ti-adjustments"></i> Contribution settings</div>
          <div class="grid2">
            <div class="form-row"><label class="form-label">Management fund, $ per share per month</label><input class="inp" id="lg-mgmt" type="number" min="0" step="0.01" value="${L.mgmtRate}"></div>
            <div class="form-row"><label class="form-label">Sinking fund, $ per share per month</label><input class="inp" id="lg-sink" type="number" min="0" step="0.01" value="${L.sinkRate}"></div>
            <div class="form-row"><label class="form-label">Interest on late payment, % a year</label><input class="inp" id="lg-int" type="number" min="0" step="0.1" value="${L.interestRate}"></div>
            <div class="form-row"><label class="form-label">Days allowed to pay</label><input class="inp" id="lg-due" type="number" min="0" value="${L.dueDays}"></div>
            <div class="form-row"><label class="form-label">Management fund opening balance</label><input class="inp" id="lg-om" type="number" step="0.01" value="${L.openingMgmt}"></div>
            <div class="form-row"><label class="form-label">Sinking fund opening balance</label><input class="inp" id="lg-os" type="number" step="0.01" value="${L.openingSink}"></div>
          </div>
          <div class="form-row" style="display:flex;gap:10px;align-items:center">
            <label style="display:flex;gap:6px;align-items:center;font-size:12.5px"><input type="checkbox" id="lg-gst" ${L.gstRegistered ? 'checked' : ''}> The management corporation is GST-registered</label>
            <input class="inp" id="lg-gstrate" type="number" min="0" step="0.1" value="${L.gstRate}" style="max-width:80px" aria-label="GST rate"> <span style="font-size:12px;color:var(--mx-secondary)">%</span>
          </div>
          <button class="btn btn-sm btn-primary" onclick="saveLedgerSettings()"><i class="ti ti-device-floppy"></i> Save settings</button>
        </div>
        <div class="card">
          <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-chart-pie-2"></i> Share values</span><span style="font-size:11.5px;color:var(--mx-secondary)">Total on record: ${X.totalShare(s)}</span></div>
          <div class="tbl-wrap"><table>
            <thead><tr><th>Unit</th><th>Owner</th><th>Share value</th><th>Each quarter</th></tr></thead>
            <tbody>${s.units.map((u, i) => `<tr><td><span class="unit-tag">${u.unit}</span></td><td>${u.owner}</td><td><input class="inp" style="max-width:80px;padding:5px 8px" type="number" min="0" id="lg-sv-${i}" value="${Number(u.shareValue) || 0}"></td><td>${money(X.levyFor(s, u).total)}</td></tr>`).join('') || `<tr><td colspan="4">${emptyState('ti-users', 'No units yet', 'Add units under Owners & Tenants.')}</td></tr>`}</tbody>
          </table></div>
          ${s.units.length ? '<button class="btn btn-sm btn-primary" style="margin-top:10px" onclick="saveShareValues()"><i class="ti ti-device-floppy"></i> Save share values</button>' : ''}
        </div>
      </div>

      <div class="card" style="margin-bottom:14px">
        <div class="card-title"><i class="ti ti-receipt-2"></i> Contribution invoices</div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Invoice</th><th>Unit</th><th>Period</th><th>Due</th><th>Total</th><th>Paid</th><th>Unpaid</th><th></th></tr></thead>
          <tbody>${invs.map(i => {
            const o = X.outstanding(i), late = o > 0 && X.daysBetween(i.due, today()) > 0;
            return `<tr><td class="mono" style="font-size:11.5px">${i.no}</td><td><span class="unit-tag">${i.unit}</span></td><td>${i.period}</td><td>${i.due}</td><td>${money(X.invoiceTotal(i))}</td><td>${money(i.paid)}</td>
              <td>${o > 0 ? `<span class="badge ${late ? 'b-red' : 'b-amber'}">${money(o)}${late ? ' overdue' : ''}</span>` : '<span class="badge b-green">Paid</span>'}</td>
              <td style="display:flex;gap:6px">${o > 0 ? `<button class="btn btn-sm btn-primary" onclick="openReceiptModal('${i.unit}')">Record payment</button>` : ''}<button class="btn btn-sm" onclick="printLevyInvoice('${i.id}')"><i class="ti ti-printer"></i></button></td></tr>`;
          }).join('') || `<tr><td colspan="8">${emptyState('ti-receipt-2', 'No contributions raised yet', '')}</td></tr>`}</tbody>
        </table></div>
      </div>

      <div class="grid2">
        <div class="card">
          <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-cash-banknote"></i> Receipts</span><button class="btn btn-sm" onclick="openReceiptModal()"><i class="ti ti-plus"></i> Record payment</button></div>
          ${(s.receipts || []).slice(0, 12).map(r => `<div class="stat-row"><div><div style="font-weight:500">${r.unit} · ${money(r.amount)}</div><div style="font-size:11px;color:var(--mx-muted)">${r.date} · ${r.method}${r.ref ? ' · ' + r.ref : ''} · ${r.applied.map(a => a.no).join(', ') || 'held as credit'}${r.credit > 0 ? ` · ${money(r.credit)} credit` : ''}</div></div></div>`).join('') || emptyState('ti-cash-banknote', 'No receipts recorded yet', '')}
        </div>
        <div class="card">
          <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-arrow-up-right"></i> Paid out of the funds</span><button class="btn btn-sm" onclick="openFundExpenseModal()"><i class="ti ti-plus"></i> Add</button></div>
          ${(s.fundExpenses || []).slice().sort((a, b) => b.date.localeCompare(a.date)).map(e => `<div class="stat-row"><div><div style="font-weight:500">${e.payee} · ${money(e.amount)}</div><div style="font-size:11px;color:var(--mx-muted)">${e.date} · ${e.category ? e.category + ' · ' : ''}${e.desc}</div></div><span class="badge ${e.fund === 'Sinking' ? 'b-purple' : 'b-blue'}">${e.fund} fund</span></div>`).join('') || emptyState('ti-arrow-up-right', 'Nothing recorded yet', '')}
        </div>
      </div>`;
  }
  function saveLedgerSettings() {
    MX.set(s => { s.ledger = { mgmtRate: num('lg-mgmt'), sinkRate: num('lg-sink'), interestRate: num('lg-int'), dueDays: num('lg-due'), openingMgmt: num('lg-om'), openingSink: num('lg-os'), gstRegistered: $('lg-gst').checked, gstRate: num('lg-gstrate') }; });
    ok('Contribution settings saved'); renderLedger();
  }
  function saveShareValues() {
    MX.set(s => s.units.forEach((u, i) => { u.shareValue = Math.max(0, Math.round(num('lg-sv-' + i))); }));
    ok('Share values saved'); renderLedger();
  }
  function raiseQuarterLevy() {
    const issued = today();
    const period = X.quarterLabel(issued);
    if (!confirm(`Raise ${period} contribution invoices for every unit that has a share value and has not been invoiced yet?`)) return;
    let added = 0;
    MX.set(s => { added = X.runLevy(s, issued, MX.uid).length; });
    added ? ok(`${added} invoice${added === 1 ? '' : 's'} raised for ${period}`) : err('Nothing to raise: check the rates and share values');
    renderLedger();
  }
  function openReceiptModal(unit) {
    const s = state();
    openModal('Record a payment received', `
      <div class="form-row"><label class="form-label">Unit</label><select class="inp" id="rc-unit" onchange="document.getElementById('rc-amount').value = MXStrata.unitBalance(MX.get(), this.value) > 0 ? MXStrata.unitBalance(MX.get(), this.value) : ''">${s.units.map(u => `<option ${u.unit === unit ? 'selected' : ''}>${u.unit}</option>`).join('')}</select></div>
      <div class="form-row"><label class="form-label">Amount received ($)</label><input class="inp" id="rc-amount" type="number" min="0" step="0.01" value="${unit && X.unitBalance(s, unit) > 0 ? X.unitBalance(s, unit) : ''}"></div>
      <div class="grid2">
        <div class="form-row"><label class="form-label">Date</label><input class="inp" id="rc-date" type="date" value="${today()}"></div>
        <div class="form-row"><label class="form-label">How it was paid</label><select class="inp" id="rc-method"><option>PayNow</option><option>GIRO</option><option>Bank transfer</option><option>Cheque</option><option>Cash</option></select></div>
      </div>
      <div class="form-row"><label class="form-label">Bank reference</label><input class="inp" id="rc-ref" placeholder="Optional"></div>
      <p style="font-size:11.5px;color:var(--mx-muted);margin-bottom:10px">The payment goes against the unit's oldest unpaid invoice first.</p>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitReceipt()">Record payment</button>`);
  }
  function submitReceipt() {
    const unit = $('rc-unit').value, amount = num('rc-amount');
    if (!(amount > 0)) return err('Enter the amount received');
    MX.set(s => { X.allocateReceipt(s, unit, amount, { date: $('rc-date').value || today(), method: $('rc-method').value, ref: $('rc-ref').value }, MX.uid); });
    closeModal(); ok(`Payment of ${money(amount)} recorded for ${unit}`);
    renderLedger(); renderArrears();
  }
  function openFundExpenseModal() {
    openModal('Record a payment out of a fund', `
      <div class="form-row"><label class="form-label">Fund</label><select class="inp" id="fx-fund"><option>Management</option><option>Sinking</option></select></div>
      <div class="form-row"><label class="form-label">Budget category</label><input class="inp" id="fx-cat" list="fx-cats" placeholder="e.g. Cleaning"><datalist id="fx-cats">${(global.budgetCategories ? global.budgetCategories() : []).map(c => `<option value="${c}">`).join('')}</datalist></div>
      <div class="form-row"><label class="form-label">Paid to</label><input class="inp" id="fx-payee" placeholder="e.g. CleanCo Pte Ltd"></div>
      <div class="form-row"><label class="form-label">What for</label><input class="inp" id="fx-desc" placeholder="e.g. Cleaning contract, June"></div>
      <div class="grid2">
        <div class="form-row"><label class="form-label">Amount ($)</label><input class="inp" id="fx-amount" type="number" min="0" step="0.01"></div>
        <div class="form-row"><label class="form-label">Date</label><input class="inp" id="fx-date" type="date" value="${today()}"></div>
      </div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitFundExpense()">Record</button>`);
  }
  function submitFundExpense() {
    if (!$('fx-payee').value.trim() || !(num('fx-amount') > 0)) return err('Enter who was paid and the amount');
    MX.set(s => { s.fundExpenses = s.fundExpenses || []; s.fundExpenses.push({ id: MX.uid('fx'), date: $('fx-date').value || today(), fund: $('fx-fund').value, category: $('fx-cat').value.trim(), payee: $('fx-payee').value.trim(), desc: $('fx-desc').value.trim(), amount: num('fx-amount') }); });
    closeModal(); ok('Recorded'); renderLedger();
  }
  function printLevyInvoice(id) {
    const s = state(), i = (s.levyInvoices || []).find(x => x.id === id); if (!i) return;
    const u = s.units.find(x => x.unit === i.unit) || { owner: '' };
    const L = X.ledgerOf(s);
    MXUtil.printRecord(`Contribution invoice ${i.no}`, `${letterhead()}
      <p>To: <strong>${u.owner}</strong>, Unit ${i.unit}<br>Share value: ${Number(u.shareValue) || 0}</p>
      <table><tr><th>For ${i.period}</th><th>Amount</th></tr>
      <tr><td>Management fund contribution</td><td>${money(i.mgmt)}</td></tr>
      <tr><td>Sinking fund contribution</td><td>${money(i.sink)}</td></tr>
      ${i.gst ? `<tr><td>GST at ${L.gstRate}%</td><td>${money(i.gst)}</td></tr>` : ''}
      ${i.interest ? `<tr><td>Interest on late payment</td><td>${money(i.interest)}</td></tr>` : ''}
      <tr><td><strong>Total</strong></td><td><strong>${money(X.invoiceTotal(i))}</strong></td></tr>
      <tr><td>Received</td><td>${money(i.paid)}</td></tr>
      <tr><td><strong>Balance to pay</strong></td><td><strong>${money(X.outstanding(i))}</strong></td></tr></table>
      <p>Issued ${i.issued}. Please pay by <strong>${i.due}</strong>. Interest of ${L.interestRate}% a year applies to late payment.</p>`);
  }

  /* ───────────── Arrears ───────────── */
  const NEXT_STEP = ['First reminder', 'Second reminder', 'Letter of demand'];
  function renderArrears() {
    const root = $('arrears-root'); if (!root) return;
    const s = state(), rows = X.ageing(s, today()).filter(r => r.overdue > 0);
    const total = rows.reduce((a, r) => a + r.overdue, 0);
    const actions = s.arrearsActions || [];
    root.innerHTML = `
      <div class="grid4" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Units in arrears</div><div class="kpi-value">${rows.length}</div><div class="kpi-sub">of ${s.units.length} on record</div></div>
        <div class="kpi"><div class="kpi-label">Total past due</div><div class="kpi-value" style="font-size:20px;color:${total ? 'var(--mx-red)' : 'var(--mx-white)'}">${money(total)}</div></div>
        <div class="kpi"><div class="kpi-label">Over 90 days</div><div class="kpi-value" style="font-size:20px">${money(rows.reduce((a, r) => a + r.over90, 0))}</div></div>
        <div class="kpi"><div class="kpi-label">Interest accrued, not yet charged</div><div class="kpi-value" style="font-size:20px">${money(rows.reduce((a, r) => a + r.interest, 0))}</div></div>
      </div>
      <div class="card">
        <div class="card-title"><i class="ti ti-alert-triangle"></i> Unpaid contributions by age</div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Unit</th><th>Owner</th><th>1 to 30 days</th><th>31 to 60</th><th>61 to 90</th><th>Over 90</th><th>Past due</th><th>Interest</th><th>Last step</th><th></th></tr></thead>
          <tbody>${rows.map(r => {
            const u = s.units.find(x => x.unit === r.unit) || { owner: '' };
            const done = actions.filter(a => a.unit === r.unit).sort((a, b) => b.date.localeCompare(a.date));
            const next = NEXT_STEP[Math.min(done.length, NEXT_STEP.length - 1)];
            return `<tr><td><span class="unit-tag">${r.unit}</span></td><td>${u.owner}</td><td>${money(r.d30)}</td><td>${money(r.d60)}</td><td>${money(r.d90)}</td><td>${money(r.over90)}</td>
              <td><strong style="color:var(--mx-red)">${money(r.overdue)}</strong></td><td>${money(r.interest)}</td>
              <td style="font-size:11.5px">${done[0] ? `${done[0].kind}<br><span style="color:var(--mx-muted)">${done[0].date}</span>` : '—'}</td>
              <td style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-sm btn-primary" onclick="sendArrearsStep('${r.unit}','${next}')">${next}</button>
              ${r.interest > 0 ? `<button class="btn btn-sm" onclick="chargeInterest('${r.unit}')">Charge interest</button>` : ''}
              <button class="btn btn-sm" onclick="openReceiptModal('${r.unit}')">Record payment</button></td></tr>`;
          }).join('') || `<tr><td colspan="10">${emptyState('ti-circle-check', 'No unit is behind on contributions', '')}</td></tr>`}</tbody>
        </table></div>
        <p style="font-size:11.5px;color:var(--mx-muted);margin-top:10px">An owner who still owes contributions 3 days before a general meeting cannot vote at it. The AGM / EGM page uses this list to build the voter list.</p>
      </div>`;
  }
  function sendArrearsStep(unit, kind) {
    const s = state(), r = X.ageing(s, today()).find(x => x.unit === unit); if (!r) return;
    const u = s.units.find(x => x.unit === unit) || { owner: '' };
    const L = X.ledgerOf(s);
    const open = (s.levyInvoices || []).filter(i => i.unit === unit && X.outstanding(i) > 0 && X.daysBetween(i.due, today()) > 0);
    const demand = kind === 'Letter of demand';
    MXUtil.printRecord(`${kind}: Unit ${unit}`, `${letterhead()}<p>${today()}</p>
      <p>To: <strong>${u.owner}</strong>, Unit ${unit}</p>
      <p><strong>${demand ? 'Letter of demand for unpaid contributions' : kind + ': contributions past due'}</strong></p>
      <p>Our records show the following contributions to the management and sinking funds remain unpaid:</p>
      <table><tr><th>Invoice</th><th>Period</th><th>Due</th><th>Unpaid</th></tr>
      ${open.map(i => `<tr><td>${i.no}</td><td>${i.period}</td><td>${i.due}</td><td>${money(X.outstanding(i))}</td></tr>`).join('')}
      <tr><td colspan="3"><strong>Total past due</strong></td><td><strong>${money(r.overdue)}</strong></td></tr></table>
      <p>Interest at ${L.interestRate}% a year is accruing on the unpaid amount${r.interest > 0 ? ` (${money(r.interest)} to date)` : ''}.</p>
      <p>${demand ? 'Unless the full amount is received within 14 days of this letter, the management corporation may recover it as a debt, with interest and costs, without further notice.' : 'Please pay within 14 days. If you have paid in the last few days, please ignore this reminder.'}</p>
      <p>An owner whose contributions are unpaid 3 days before a general meeting is not entitled to vote at that meeting.</p>
      <p>For the Management Corporation</p>`);
    MX.set(st => { st.arrearsActions = st.arrearsActions || []; st.arrearsActions.push({ id: MX.uid('aa'), unit, date: today(), kind, amount: r.overdue }); });
    ok(`${kind} prepared for ${unit} and logged`); renderArrears();
  }
  function chargeInterest(unit) {
    const s = state(), r = X.ageing(s, today()).find(x => x.unit === unit);
    if (!r || !confirm(`Add ${money(r.interest)} of late-payment interest to ${unit}'s account, worked out to today?`)) return;
    // Interest is always re-worked from the unpaid contribution, so charging again later replaces the figure instead of stacking.
    MX.set(st => (st.levyInvoices || []).filter(i => i.unit === unit).forEach(i => { const a = X.accruedInterest(st, i, today()); if (a > 0) { i.interest = a; i.interestTo = today(); } }));
    ok('Interest added to the account'); renderArrears();
  }

  /* ───────────── General meetings ───────────── */
  function renderMeetings() {
    const root = $('meetings-root'); if (!root) return;
    const s = state(), cap = X.proxyCap(lots());
    const list = (s.meetings || []).slice().sort((a, b) => b.date.localeCompare(a.date));
    root.innerHTML = list.map(m => {
      const q = X.quorum(s, m), deadline = X.noticeDeadline(m), breaches = X.proxyBreaches(m, lots());
      const noticeLate = m.noticeSentOn ? m.noticeSentOn > deadline : today() > deadline;
      const notice = m.noticeSentOn ? `<span class="badge ${noticeLate ? 'b-red' : 'b-green'}">Notice sent ${m.noticeSentOn}${noticeLate ? ', after the deadline' : ''}</span>`
        : `<span class="badge ${noticeLate ? 'b-red' : 'b-amber'}">${noticeLate ? 'Notice deadline passed on ' : 'Notice must go out by '}${deadline}</span>`;
      const present = Object.entries(m.attendance || {});
      const barred = s.units.filter(u => !X.eligibleToVote(s, u.unit, m.date));
      return `<div class="card" style="margin-bottom:14px">
        <div class="card-title" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
          <span><i class="ti ti-gavel"></i> ${m.type} · ${m.date}${m.time ? ', ' + m.time : ''} <span class="badge ${m.status === 'Voting open' ? 'b-green' : m.status === 'Closed' ? 'b-gray' : 'b-blue'}" style="margin-left:6px">${m.status}</span></span>
          <span style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn btn-sm" onclick="printMeetingNotice('${m.id}')"><i class="ti ti-printer"></i> Notice and proxy form</button>
            <button class="btn btn-sm" onclick="printVoterList('${m.id}')"><i class="ti ti-printer"></i> Voter list</button>
            ${!m.noticeSentOn ? `<button class="btn btn-sm" onclick="markNoticeSent('${m.id}')">Mark notice sent</button>` : ''}
            ${m.status === 'Planned' ? `<button class="btn btn-sm btn-primary" onclick="setMeetingStatus('${m.id}','Voting open')">Open voting</button>` : ''}
            ${m.status === 'Voting open' ? `<button class="btn btn-sm btn-danger" onclick="setMeetingStatus('${m.id}','Closed')">Close meeting</button>` : ''}
          </span>
        </div>
        <div class="stat-row"><span style="color:var(--mx-secondary)">Venue</span><span>${m.venue || '—'}</span></div>
        <div class="stat-row"><span style="color:var(--mx-secondary)">Notice (${X.noticeDays(m)} days${X.noticeDays(m) === 21 ? ', a special resolution is on the agenda' : ''})</span>${notice}</div>
        <div class="stat-row"><span style="color:var(--mx-secondary)">Quorum: 30% of share value</span><span>${q.present} of ${q.total} shares present (${q.pct}%) <span class="badge ${q.met ? 'b-green' : 'b-amber'}" style="margin-left:6px">${q.met ? 'Quorum met' : 'No quorum yet'}</span></span></div>
        <div class="stat-row"><span style="color:var(--mx-secondary)">Not entitled to vote (contributions unpaid)</span><span>${barred.length ? barred.map(u => u.unit).join(', ') : 'None'}</span></div>
        ${breaches.length ? `<div class="stat-row"><span style="color:var(--mx-red)">Proxy limit exceeded</span><span>${breaches.map(b => `${b.name} holds ${b.units}, limit ${b.cap}`).join('; ')}</span></div>` : ''}

        <div style="display:flex;justify-content:space-between;align-items:center;margin:14px 0 6px"><strong style="font-size:12.5px;color:var(--mx-white)">Attendance (${present.length})</strong>
          ${m.status !== 'Closed' ? `<button class="btn btn-sm" onclick="openAttendanceModal('${m.id}')"><i class="ti ti-plus"></i> Register a unit</button>` : ''}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${present.map(([unit, a]) => `<span class="badge ${X.eligibleToVote(s, unit, m.date) ? 'b-teal' : 'b-red'}">${unit} · ${a.proxy ? 'proxy: ' + a.proxy : 'in person'}</span>`).join('') || '<span style="font-size:12px;color:var(--mx-muted)">Nobody registered yet. One proxy holder may act for at most ' + cap + ' units.</span>'}</div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin:16px 0 6px"><strong style="font-size:12.5px;color:var(--mx-white)">Motions</strong>
          ${m.status === 'Planned' ? `<button class="btn btn-sm" onclick="openMotionModal('${m.id}')"><i class="ti ti-plus"></i> Add motion</button>` : ''}</div>
        ${(m.motions || []).map((mo, n) => {
          const r = X.motionResult(s, m, mo);
          return `<div class="stat-row" style="align-items:flex-start;gap:12px"><div style="flex:1"><div style="font-weight:500">${n + 1}. ${mo.title}</div>
            <div style="font-size:11.5px;color:var(--mx-secondary);margin-top:3px">${mo.resolutionType} · needs ${r.threshold} of the share value voted · ${r.votes} unit${r.votes === 1 ? '' : 's'} voted · for ${r.forShare}, against ${r.againstShare}, abstain ${r.abstainShare} (shares) · ${r.pctFor}% for</div></div>
            <div style="display:flex;gap:6px;align-items:center">
              ${m.status === 'Closed' ? `<span class="badge ${r.carried && q.met ? 'b-green' : 'b-red'}">${!q.met ? 'No quorum' : r.carried ? 'Carried' : 'Not carried'}</span>` : `<span class="badge ${r.carried ? 'b-green' : 'b-gray'}">${r.carried ? 'Leading' : 'Not yet'}</span>`}
              ${m.status === 'Voting open' ? `<button class="btn btn-sm" onclick="openPaperVoteModal('${m.id}','${mo.id}')">Enter a vote</button>` : ''}
            </div></div>`;
        }).join('') || '<div style="font-size:12px;color:var(--mx-muted)">No motions yet.</div>'}
      </div>`;
    }).join('') || `<div class="card">${emptyState('ti-gavel', 'No meetings yet', 'Call the next annual general meeting to start.')}</div>`;
  }
  function openMeetingModal() {
    openModal('Call a general meeting', `
      <div class="form-row"><label class="form-label">Kind</label><select class="inp" id="mt-type"><option>Annual General Meeting</option><option>Extraordinary General Meeting</option></select></div>
      <div class="grid2">
        <div class="form-row"><label class="form-label">Date</label><input class="inp" id="mt-date" type="date" value="${X.addDays(today(), 28)}"></div>
        <div class="form-row"><label class="form-label">Time</label><input class="inp" id="mt-time" placeholder="e.g. 7:30pm"></div>
      </div>
      <div class="form-row"><label class="form-label">Venue</label><input class="inp" id="mt-venue" placeholder="e.g. Function Room A"></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitMeeting()">Create meeting</button>`);
  }
  function submitMeeting() {
    if (!$('mt-date').value) return err('Choose the date');
    MX.set(s => { s.meetings = s.meetings || []; s.meetings.push({ id: MX.uid('mt'), type: $('mt-type').value, date: $('mt-date').value, time: $('mt-time').value.trim(), venue: $('mt-venue').value.trim(), noticeSentOn: '', status: 'Planned', attendance: {}, motions: [] }); });
    closeModal(); ok('Meeting created. Add the motions, then send the notice.'); renderMeetings();
  }
  const withMeeting = (id, fn) => MX.set(s => { const m = (s.meetings || []).find(x => x.id === id); if (m) fn(m, s); });
  function openMotionModal(id) {
    openModal('Add a motion', `
      <div class="form-row"><label class="form-label">Motion</label><input class="inp" id="mo-title" placeholder="e.g. To approve the budget for the coming year"></div>
      <div class="form-row"><label class="form-label">Kind of resolution</label><select class="inp" id="mo-type"><option>Ordinary resolution</option><option>Special resolution</option></select></div>
      <p style="font-size:11.5px;color:var(--mx-muted);margin-bottom:10px">A special resolution lengthens the notice period from 14 to 21 days.</p>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitMotion('${id}')">Add motion</button>`);
  }
  function submitMotion(id) {
    if (!$('mo-title').value.trim()) return err('Enter the motion');
    withMeeting(id, m => m.motions.push({ id: MX.uid('mo'), title: $('mo-title').value.trim(), resolutionType: $('mo-type').value, votes: {} }));
    closeModal(); renderMeetings();
  }
  function markNoticeSent(id) { withMeeting(id, m => { m.noticeSentOn = today(); }); ok('Notice date recorded'); renderMeetings(); }
  function setMeetingStatus(id, status) {
    if (status === 'Closed' && !confirm('Close the meeting? Voting stops and the results are final.')) return;
    withMeeting(id, m => { m.status = status; });
    if (status === 'Closed') MX.set(s => { const m = s.meetings.find(x => x.id === id); if (m.type === 'Annual General Meeting') s.governance.lastAGMDate = m.date; });
    renderMeetings();
  }
  function openAttendanceModal(id) {
    const s = state(), m = s.meetings.find(x => x.id === id);
    openModal('Register a unit as present', `
      <div class="form-row"><label class="form-label">Unit</label><select class="inp" id="at-unit">${s.units.filter(u => !(u.unit in m.attendance)).map(u => `<option value="${u.unit}">${u.unit} · ${u.owner}${X.eligibleToVote(s, u.unit, m.date) ? '' : ' (cannot vote: contributions unpaid)'}</option>`).join('')}</select></div>
      <div class="form-row"><label class="form-label">Proxy holder's name</label><input class="inp" id="at-proxy" placeholder="Leave empty if the owner attends in person"></div>
      <p style="font-size:11.5px;color:var(--mx-muted);margin-bottom:10px">One proxy holder may act for at most ${X.proxyCap(lots())} units (2% of the lots, or 2 if that is more).</p>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitAttendance('${id}')">Register</button>`);
  }
  function submitAttendance(id) {
    const unit = $('at-unit').value, proxy = $('at-proxy').value.trim(); if (!unit) return;
    const m = state().meetings.find(x => x.id === id);
    if (proxy && Object.values(m.attendance).filter(a => a.proxy === proxy).length >= X.proxyCap(lots())) return err(`${proxy} already holds the most proxies allowed (${X.proxyCap(lots())})`);
    withMeeting(id, mm => { mm.attendance[unit] = proxy ? { proxy } : { inPerson: true }; });
    closeModal(); renderMeetings();
  }
  function openPaperVoteModal(id, motionId) {
    const s = state(), m = s.meetings.find(x => x.id === id), mo = m.motions.find(x => x.id === motionId);
    const can = s.units.filter(u => X.eligibleToVote(s, u.unit, m.date));
    openModal('Enter a vote', `
      <p style="font-size:12.5px;color:var(--mx-secondary);margin-bottom:10px">${mo.title}</p>
      <div class="form-row"><label class="form-label">Unit</label><select class="inp" id="pv-unit">${can.map(u => `<option value="${u.unit}">${u.unit} · ${u.owner} · ${Number(u.shareValue) || 0} shares${mo.votes[u.unit] ? ' (voted ' + mo.votes[u.unit] + ')' : ''}</option>`).join('')}</select></div>
      <div class="form-row"><label class="form-label">Vote</label><select class="inp" id="pv-choice"><option value="for">For</option><option value="against">Against</option><option value="abstain">Abstain</option></select></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitPaperVote('${id}','${motionId}')">Record vote</button>`);
  }
  function submitPaperVote(id, motionId) {
    const unit = $('pv-unit').value, choice = $('pv-choice').value; if (!unit) return;
    withMeeting(id, m => { m.motions.find(x => x.id === motionId).votes[unit] = choice; });
    closeModal(); renderMeetings();
  }
  function printMeetingNotice(id) {
    const s = state(), m = s.meetings.find(x => x.id === id);
    MXUtil.printRecord(`Notice of ${m.type}`, `${letterhead()}
      <p><strong>Notice of ${m.type}</strong></p>
      <p>Notice is given that the ${m.type.toLowerCase()} of the management corporation will be held on <strong>${m.date}</strong>${m.time ? ' at <strong>' + m.time + '</strong>' : ''}${m.venue ? ' at ' + m.venue : ''}.</p>
      <p><strong>Agenda</strong></p>
      <table><tr><th>No.</th><th>Motion</th><th>Resolution</th></tr>${(m.motions || []).map((mo, n) => `<tr><td>${n + 1}</td><td>${mo.title}</td><td>${mo.resolutionType}</td></tr>`).join('')}</table>
      <p>Quorum is 30% of the aggregate share value. A subsidiary proprietor whose contributions are unpaid 3 days before the meeting is not entitled to vote. A proxy holder may act for at most ${X.proxyCap(lots())} lots.</p>
      <p>Latest date for this notice to be served: ${X.noticeDeadline(m)} (${X.noticeDays(m)} days before the meeting).</p>
      <hr><p><strong>Proxy form</strong></p>
      <p>I/We ______________________________ being the subsidiary proprietor(s) of Unit __________ appoint ______________________________ (NRIC/passport last 4 characters: ________) as my/our proxy to attend and vote on my/our behalf at the ${m.type.toLowerCase()} on ${m.date} and at any adjournment.</p>
      <table><tr><th>No.</th><th>Motion</th><th>For</th><th>Against</th><th>Abstain</th></tr>${(m.motions || []).map((mo, n) => `<tr><td>${n + 1}</td><td>${mo.title}</td><td></td><td></td><td></td></tr>`).join('')}</table>
      <p>Signature: ______________________ &nbsp; Date: ______________</p>
      <p style="font-size:11px">This form is a working draft. Check it against the proxy form prescribed under the Building Maintenance and Strata Management Act before issuing.</p>`);
  }
  function printVoterList(id) {
    const s = state(), m = s.meetings.find(x => x.id === id);
    MXUtil.printRecord(`Voter list: ${m.type} on ${m.date}`, `${letterhead()}
      <p>Subsidiary proprietors entitled to vote, as at ${today()}. Contributions due on or before ${X.addDays(m.date, -3)} must be paid to vote.</p>
      <table><tr><th>Unit</th><th>Subsidiary proprietor</th><th>Share value</th><th>Entitled to vote</th></tr>
      ${s.units.map(u => `<tr><td>${u.unit}</td><td>${u.owner}</td><td>${Number(u.shareValue) || 0}</td><td>${X.eligibleToVote(s, u.unit, m.date) ? 'Yes' : 'No: contributions unpaid (' + money(X.unitBalance(s, u.unit)) + ')'}</td></tr>`).join('')}</table>
      <p>Total share value on record: ${X.totalShare(s)}. Quorum: ${Math.ceil(X.totalShare(s) * 0.3)} shares.</p>`);
  }

  /* ───────────── Statutory calendar ───────────── */
  const STATUS_BADGE = { 'Overdue': 'b-red', 'Due soon': 'b-amber', 'On track': 'b-green', 'No date': 'b-gray' };
  function renderCompliance() {
    const root = $('compliance-root'); if (!root) return;
    const s = state(), p = s.buildingProfile || {};
    const items = (s.complianceItems || []).slice().sort((a, b) => (a.nextDue || '9').localeCompare(b.nextDue || '9'));
    const count = (st) => items.filter(i => X.complianceStatus(i, today()) === st).length;
    root.innerHTML = `
      <div class="grid4" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Overdue</div><div class="kpi-value" style="color:${count('Overdue') ? 'var(--mx-red)' : 'var(--mx-white)'}">${count('Overdue')}</div></div>
        <div class="kpi"><div class="kpi-label">Due within 60 days</div><div class="kpi-value" style="color:${count('Due soon') ? 'var(--mx-amber)' : 'var(--mx-white)'}">${count('Due soon')}</div></div>
        <div class="kpi"><div class="kpi-label">On track</div><div class="kpi-value">${count('On track')}</div></div>
        <div class="kpi"><div class="kpi-label">Duties tracked</div><div class="kpi-value">${items.length}</div></div>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-title"><i class="ti ti-building-skyscraper"></i> Building profile</div>
        <div class="grid4">
          <div class="form-row"><label class="form-label">Year completed</label><input class="inp" id="bp-year" type="number" value="${p.yearBuilt || ''}"></div>
          <div class="form-row"><label class="form-label">Passenger lifts</label><input class="inp" id="bp-lifts" type="number" min="0" value="${p.lifts || 0}"></div>
          <div class="form-row"><label class="form-label">Escalators</label><input class="inp" id="bp-esc" type="number" min="0" value="${p.escalators || 0}"></div>
          <div class="form-row"><label class="form-label">EV chargers</label><input class="inp" id="bp-ev" type="number" min="0" value="${p.evChargers || 0}"></div>
        </div>
        <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;margin-bottom:12px">
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="bp-24" ${p.over24m ? 'checked' : ''}> Taller than 24 m</label>
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="bp-fire" ${p.fireSystem ? 'checked' : ''}> Has a fire alarm, sprinkler or wet riser</label>
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="bp-pool" ${p.pool ? 'checked' : ''}> Has a swimming pool</label>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm" onclick="saveBuildingProfile()"><i class="ti ti-device-floppy"></i> Save profile</button>
          <button class="btn btn-sm btn-primary" onclick="suggestCompliance()"><i class="ti ti-wand"></i> Suggest duties from this profile</button>
        </div>
      </div>
      <div class="card">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-calendar-due"></i> Statutory and recurring duties</span><button class="btn btn-sm" onclick="openComplianceModal()"><i class="ti ti-plus"></i> Add a duty</button></div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Duty</th><th>Authority</th><th>Cycle</th><th>Last done</th><th>Next due</th><th>Status</th><th></th></tr></thead>
          <tbody>${items.map(i => { const st = X.complianceStatus(i, today()); const d = i.nextDue ? X.daysBetween(today(), i.nextDue) : null;
            return `<tr><td><div style="font-weight:500">${i.name}</div><div style="font-size:11px;color:var(--mx-muted)">${i.basis || ''}</div></td><td><span class="badge b-blue">${i.authority}</span></td>
              <td>${i.months >= 12 && i.months % 12 === 0 ? (i.months / 12) + ' yr' : i.months + ' mth'}</td><td>${i.lastDone || '—'}</td><td>${i.nextDue || '—'}</td>
              <td><span class="badge ${STATUS_BADGE[st]}">${st}${d !== null && st !== 'On track' ? (d < 0 ? ` by ${-d} days` : ` in ${d} days`) : ''}</span></td>
              <td style="display:flex;gap:6px"><button class="btn btn-sm btn-success" onclick="markComplianceDone('${i.id}')">Done</button><button class="btn btn-sm" onclick="openComplianceModal('${i.id}')">Edit</button></td></tr>`; }).join('')
            || `<tr><td colspan="7">${emptyState('ti-calendar-due', 'Nothing tracked yet', 'Fill in the building profile and choose "Suggest duties".')}</td></tr>`}</tbody>
        </table></div>
        <p style="font-size:11.5px;color:var(--mx-muted);margin-top:10px">The suggested duties and cycles are a starting list drawn from SCDF, BCA and NEA guidance. Confirm each requirement and date for this building with the authority; cycles can be edited.</p>
      </div>`;
  }
  const readProfile = () => ({ yearBuilt: num('bp-year') || '', lifts: num('bp-lifts'), escalators: num('bp-esc'), evChargers: num('bp-ev'), over24m: $('bp-24').checked, fireSystem: $('bp-fire').checked, pool: $('bp-pool').checked });
  function saveBuildingProfile() { const p = readProfile(); MX.set(s => { s.buildingProfile = p; }); ok('Building profile saved'); renderCompliance(); }
  function suggestCompliance() {
    const p = readProfile();
    let added = 0;
    MX.set(s => {
      s.buildingProfile = p; s.complianceItems = s.complianceItems || [];
      for (const t of X.complianceTemplate(p, today())) {
        if (s.complianceItems.some(i => i.name === t.name)) continue;
        s.complianceItems.push({ id: MX.uid('cp'), ...t }); added++;
      }
    });
    added ? ok(`${added} dut${added === 1 ? 'y' : 'ies'} added. Set each one's real next date.`) : MXUtil.toast('Every suggested duty is already on the list', 'info');
    renderCompliance();
  }
  function markComplianceDone(id) {
    MX.set(s => { const i = s.complianceItems.find(x => x.id === id); if (i) X.completeCompliance(i, today()); });
    ok('Marked done; next date moved on by its cycle'); renderCompliance();
  }
  function openComplianceModal(id) {
    const i = id ? state().complianceItems.find(x => x.id === id) : { name: '', authority: '', months: 12, basis: '', lastDone: '', nextDue: '', notes: '' };
    openModal(id ? 'Edit duty' : 'Add a duty', `
      <div class="form-row"><label class="form-label">Duty</label><input class="inp" id="cp-name" value="${i.name}"></div>
      <div class="grid2">
        <div class="form-row"><label class="form-label">Authority or source</label><input class="inp" id="cp-auth" value="${i.authority}" placeholder="e.g. BCA"></div>
        <div class="form-row"><label class="form-label">Repeats every (months)</label><input class="inp" id="cp-months" type="number" min="1" value="${i.months}"></div>
        <div class="form-row"><label class="form-label">Last done</label><input class="inp" id="cp-last" type="date" value="${i.lastDone}"></div>
        <div class="form-row"><label class="form-label">Next due</label><input class="inp" id="cp-next" type="date" value="${i.nextDue}"></div>
      </div>
      <div class="form-row"><label class="form-label">Note</label><input class="inp" id="cp-basis" value="${i.basis || ''}"></div>
      <div style="display:flex;gap:8px"><button class="btn btn-primary" style="flex:1;justify-content:center" onclick="submitCompliance('${id || ''}')">Save</button>
      ${id ? `<button class="btn btn-danger" onclick="deleteCompliance('${id}')">Remove</button>` : ''}</div>`);
  }
  function submitCompliance(id) {
    if (!$('cp-name').value.trim()) return err('Enter the duty');
    const v = { name: $('cp-name').value.trim(), authority: $('cp-auth').value.trim() || 'Internal', months: Math.max(1, num('cp-months')), lastDone: $('cp-last').value, nextDue: $('cp-next').value, basis: $('cp-basis').value.trim() };
    MX.set(s => { s.complianceItems = s.complianceItems || []; const i = s.complianceItems.find(x => x.id === id); if (i) Object.assign(i, v); else s.complianceItems.push({ id: MX.uid('cp'), notes: '', ...v }); });
    closeModal(); renderCompliance();
  }
  function deleteCompliance(id) { if (!confirm('Remove this duty from the calendar?')) return; MX.set(s => { s.complianceItems = s.complianceItems.filter(x => x.id !== id); }); closeModal(); renderCompliance(); }

  /* ───────────── Head-office portfolio (server only) ───────────── */
  async function renderPortfolio(boxId) {
    const box = $(boxId); if (!box) return;
    if (!MX.remote) { box.style.display = 'none'; return; }
    try {
      const data = await MX.api('GET', '/api/portfolio');
      const flag = (n, cls) => n ? `<span class="badge ${cls}">${n}</span>` : '<span style="color:var(--mx-muted)">0</span>';
      const sum = (k) => data.properties.reduce((a, p) => a + p[k], 0);
      box.style.display = '';
      box.innerHTML = `<div class="card-title"><i class="ti ti-layout-dashboard"></i> Portfolio at a glance</div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Property</th><th>Units on record</th><th>Contributions past due</th><th>Units in arrears</th><th>Open defects</th><th>Awaiting approval</th><th>Duties overdue</th><th>Duties due in 60 days</th><th>Contracts ending in 60 days</th></tr></thead>
          <tbody>${data.properties.map(p => `<tr><td style="font-weight:500">${p.name}</td><td>${p.unitsOnRecord} of ${p.units}</td><td>${p.overdue > 0 ? `<strong style="color:var(--mx-red)">${money(p.overdue)}</strong>` : money(0)}</td><td>${flag(p.unitsInArrears, 'b-red')}</td><td>${flag(p.openDefects, 'b-amber')}</td><td>${flag(p.pendingApprovals, 'b-amber')}</td><td>${flag(p.complianceOverdue, 'b-red')}</td><td>${flag(p.complianceDueSoon, 'b-amber')}</td><td>${flag(p.contractsExpiring, 'b-amber')}</td></tr>`).join('')
            || `<tr><td colspan="9">${emptyState('ti-building-community', 'No properties yet', '')}</td></tr>`}</tbody>
          ${data.properties.length > 1 ? `<tfoot><tr><td><strong>All properties</strong></td><td>${sum('unitsOnRecord')}</td><td><strong>${money(sum('overdue'))}</strong></td><td>${sum('unitsInArrears')}</td><td>${sum('openDefects')}</td><td>${sum('pendingApprovals')}</td><td>${sum('complianceOverdue')}</td><td>${sum('complianceDueSoon')}</td><td>${sum('contractsExpiring')}</td></tr></tfoot>` : ''}
        </table></div>`;
    } catch (e) { box.innerHTML = `<div class="card-title"><i class="ti ti-layout-dashboard"></i> Portfolio at a glance</div><p style="font-size:12.5px;color:var(--mx-secondary)">${e.message}</p>`; }
  }

  Object.assign(global, {
    renderLedger, saveLedgerSettings, saveShareValues, raiseQuarterLevy, openReceiptModal, submitReceipt, openFundExpenseModal, submitFundExpense, printLevyInvoice,
    renderArrears, sendArrearsStep, chargeInterest,
    renderMeetings, openMeetingModal, submitMeeting, openMotionModal, submitMotion, markNoticeSent, setMeetingStatus, openAttendanceModal, submitAttendance, openPaperVoteModal, submitPaperVote, printMeetingNotice, printVoterList,
    renderCompliance, saveBuildingProfile, suggestCompliance, markComplianceDone, openComplianceModal, submitCompliance, deleteCompliance,
    renderPortfolio,
  });
})(window);
