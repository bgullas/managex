/* MA portal screens for the budget, the audit pack and InvoiceNow files. The sums are in
   strata-core.js; helpers openModal, closeModal and emptyState come from index.html. */
(function (global) {
  const X = global.MXStrata;
  const $ = (id) => document.getElementById(id);
  const money = (n) => (n < 0 ? '-$' : '$') + Math.abs(Number(n) || 0).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (id) => Number($(id).value) || 0;
  const today = () => MX.today();
  const state = () => MX.get();
  const ok = (m) => MXUtil.toast(m, 'success');
  const err = (m) => MXUtil.toast(m, 'error');
  const property = () => { const pf = state().platform; return pf.properties.find(x => x.id === pf.currentPropertyId) || { name: 'Property', address: '' }; };
  const startMonth = () => X.ledgerOf(state()).fyStartMonth || 1;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  let yearShift = 0; // 0 = the current financial year, -1 = the one before, and so on
  const fy = () => X.fyOf(X.addMonths(X.fyOf(today(), startMonth()).start, 12 * yearShift), startMonth());
  const yearPicker = (fn) => `<span style="display:flex;gap:6px;align-items:center"><button class="btn btn-sm" onclick="shiftFinanceYear(-1,'${fn}')"><i class="ti ti-chevron-left"></i></button><strong style="color:var(--mx-white);font-size:13px">${fy().label}</strong><span style="font-size:11px;color:var(--mx-muted)">${fy().start} to ${fy().end}</span><button class="btn btn-sm" onclick="shiftFinanceYear(1,'${fn}')" ${yearShift >= 1 ? 'disabled' : ''}><i class="ti ti-chevron-right"></i></button></span>`;
  function shiftFinanceYear(d, fn) { yearShift += d; global[fn](); }
  function save(name, bytes, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ───────────── Budget ───────────── */
  function renderBudget() {
    const root = $('budget-root'); if (!root) return;
    const s = state(), r = X.budgetReport(s, fy()), L = X.ledgerOf(s);
    const bar = (pct, over) => `<div class="progress-bg" style="width:110px;margin-top:0"><div class="progress-fill ${over ? 'danger' : pct > 85 ? 'warn' : ''}" style="width:${Math.min(100, pct)}%"></div></div>`;
    const rows = (fund) => r.lines.filter(l => l.fund === fund).map(l => `<tr><td>${l.category}</td><td>${money(l.budget)}</td><td>${money(l.actual)}</td><td style="color:${l.over ? 'var(--mx-red)' : 'inherit'}">${money(l.left)}</td>
        <td><div style="display:flex;gap:8px;align-items:center">${bar(l.pct, l.over)}<span style="font-size:11.5px;color:${l.over ? 'var(--mx-red)' : 'var(--mx-secondary)'}">${l.pct}%</span></div></td>
        <td><button class="btn btn-sm" onclick="openBudgetLineModal('${l.id}')">Edit</button></td></tr>`).join('')
      + r.unbudgeted.filter(u => u.fund === fund).map(u => `<tr><td>${u.category} <span class="badge b-amber" style="margin-left:6px">Not in the budget</span></td><td>—</td><td>${money(u.actual)}</td><td>—</td><td></td><td></td></tr>`).join('');
    const table = (fund) => `<div class="card" style="margin-bottom:14px">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-chart-bar"></i> ${fund} fund</span><span style="font-size:12px;color:var(--mx-secondary)">${money(r.totals[fund].actual)} paid out of ${money(r.totals[fund].budget)} budgeted</span></div>
        <div class="tbl-wrap"><table><thead><tr><th>Category</th><th>Budget</th><th>Paid out so far</th><th>Left</th><th>Used</th><th></th></tr></thead>
        <tbody>${rows(fund) || `<tr><td colspan="6">${emptyState('ti-chart-bar', 'No budget lines for this fund', '')}</td></tr>`}</tbody></table></div></div>`;
    const differs = (a, b) => Math.abs(a - b) >= 0.01;
    root.innerHTML = `
      <div class="section-hdr">${yearPicker('renderBudget')}<span style="display:flex;gap:6px">
        <button class="btn btn-sm" onclick="printBudget()"><i class="ti ti-printer"></i> Print</button>
        ${r.hasBudget ? '' : `<button class="btn btn-sm" onclick="copyLastBudget()">Copy last year's budget</button>`}
        <button class="btn btn-sm btn-primary" onclick="openBudgetLineModal()"><i class="ti ti-plus"></i> Add a budget line</button></span></div>
      <div class="grid4" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Management fund budget</div><div class="kpi-value" style="font-size:20px">${money(r.totals.Management.budget)}</div><div class="kpi-sub">${money(r.totals.Management.actual)} paid out</div></div>
        <div class="kpi"><div class="kpi-label">Sinking fund budget</div><div class="kpi-value" style="font-size:20px">${money(r.totals.Sinking.budget)}</div><div class="kpi-sub">${money(r.totals.Sinking.actual)} paid out</div></div>
        <div class="kpi"><div class="kpi-label">Lines over budget</div><div class="kpi-value" style="color:${r.lines.some(l => l.over) ? 'var(--mx-red)' : 'var(--mx-white)'}">${r.lines.filter(l => l.over).length}</div></div>
        <div class="kpi"><div class="kpi-label">Spending outside the budget</div><div class="kpi-value" style="font-size:20px">${money(r.unbudgeted.reduce((a, u) => a + u.actual, 0))}</div></div>
      </div>
      ${table('Management')}${table('Sinking')}
      <div class="card">
        <div class="card-title"><i class="ti ti-calculator"></i> What the budget means for contributions</div>
        <div class="stat-row"><span style="color:var(--mx-secondary)">Total share value on record</span><span>${X.totalShare(s)}</span></div>
        <div class="stat-row"><span style="color:var(--mx-secondary)">Management fund rate that raises the budget</span><span>${money(r.suggestedRates.mgmt)} per share a month <span style="color:var(--mx-muted)">(now ${money(L.mgmtRate)})</span></span></div>
        <div class="stat-row"><span style="color:var(--mx-secondary)">Sinking fund rate that raises the budget</span><span>${money(r.suggestedRates.sink)} per share a month <span style="color:var(--mx-muted)">(now ${money(L.sinkRate)})</span></span></div>
        ${X.totalShare(s) && r.hasBudget && (differs(r.suggestedRates.mgmt, L.mgmtRate) || differs(r.suggestedRates.sink, L.sinkRate)) ? `<button class="btn btn-sm" style="margin-top:10px" onclick="applyBudgetRates()">Use these rates for future contributions</button>` : ''}
        <div class="form-row" style="margin-top:14px;max-width:260px"><label class="form-label">Financial year starts in</label><select class="inp" id="bg-fym" onchange="saveFyStart()">${MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === startMonth() ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
        <p style="font-size:11.5px;color:var(--mx-muted);margin-top:6px">Contribution rates are decided at a general meeting. The figures above only show what the budget works out to with the units recorded so far.</p>
      </div>`;
  }
  function categoryList() {
    const s = state(), set = new Set(['Cleaning', 'Security', 'Lift maintenance', 'Landscaping', 'Utilities', 'Insurance', 'Managing agent fee', 'General repairs', 'Pool maintenance', 'Pest control', 'Audit and professional fees', 'Repainting', 'Lift replacement']);
    (s.budgets || []).forEach(b => b.lines.forEach(l => set.add(l.category)));
    return [...set];
  }
  function openBudgetLineModal(id) {
    const b = X.budgetFor(state(), fy()), l = id ? b.lines.find(x => x.id === id) : { fund: 'Management', category: '', amount: '' };
    openModal(`${id ? 'Edit' : 'Add a'} budget line: ${fy().label}`, `
      <div class="form-row"><label class="form-label">Fund</label><select class="inp" id="bl-fund"><option ${l.fund === 'Management' ? 'selected' : ''}>Management</option><option ${l.fund === 'Sinking' ? 'selected' : ''}>Sinking</option></select></div>
      <div class="form-row"><label class="form-label">Category</label><input class="inp" id="bl-cat" list="bl-cats" value="${l.category}" placeholder="e.g. Cleaning"><datalist id="bl-cats">${categoryList().map(c => `<option value="${c}">`).join('')}</datalist></div>
      <div class="form-row"><label class="form-label">Budget for the year ($)</label><input class="inp" id="bl-amount" type="number" min="0" step="0.01" value="${l.amount}"></div>
      <div style="display:flex;gap:8px"><button class="btn btn-primary" style="flex:1;justify-content:center" onclick="submitBudgetLine('${id || ''}')">Save</button>${id ? `<button class="btn btn-danger" onclick="deleteBudgetLine('${id}')">Remove</button>` : ''}</div>`);
  }
  const ensureBudget = (s) => { s.budgets = s.budgets || []; let b = X.budgetFor(s, fy()); if (!b) { b = { id: MX.uid('bg'), fyStart: fy().start, lines: [] }; s.budgets.push(b); } return b; };
  function submitBudgetLine(id) {
    const category = $('bl-cat').value.trim(), fund = $('bl-fund').value;
    if (!category) return err('Enter the category');
    const cur = X.budgetFor(state(), fy());
    if (cur && cur.lines.some(l => l.id !== id && l.fund === fund && l.category.toLowerCase() === category.toLowerCase())) return err('That category is already in this fund\'s budget');
    MX.set(s => { const b = ensureBudget(s), l = b.lines.find(x => x.id === id); const v = { fund, category, amount: num('bl-amount') }; if (l) Object.assign(l, v); else b.lines.push({ id: MX.uid('bl'), ...v }); });
    closeModal(); renderBudget();
  }
  function deleteBudgetLine(id) { MX.set(s => { const b = X.budgetFor(s, fy()); b.lines = b.lines.filter(l => l.id !== id); }); closeModal(); renderBudget(); }
  function copyLastBudget() {
    const prev = X.budgetFor(state(), X.fyOf(X.addDays(fy().start, -1), startMonth()));
    if (!prev || !prev.lines.length) return err('There is no budget for the year before to copy');
    MX.set(s => { const b = ensureBudget(s); b.lines = prev.lines.map(l => ({ ...l, id: MX.uid('bl') })); });
    ok('Last year\'s lines copied. Adjust the amounts.'); renderBudget();
  }
  function applyBudgetRates() {
    const r = X.budgetReport(state(), fy()).suggestedRates;
    if (!confirm(`Set the rates to ${money(r.mgmt)} (management) and ${money(r.sink)} (sinking) per share a month? This applies to contributions raised from now on. Rates should be approved at a general meeting first.`)) return;
    MX.set(s => { s.ledger = { ...X.ledgerOf(s), mgmtRate: r.mgmt, sinkRate: r.sink }; });
    ok('Contribution rates updated'); renderBudget();
  }
  function saveFyStart() { MX.set(s => { s.ledger = { ...X.ledgerOf(s), fyStartMonth: num('bg-fym') }; }); yearShift = 0; renderBudget(); }
  const budgetTable = (r) => ['Management', 'Sinking'].map(fund => `<p><strong>${fund} fund</strong></p><table><tr><th>Category</th><th>Budget</th><th>Paid out</th><th>Left</th><th>Used</th></tr>
      ${r.lines.filter(l => l.fund === fund).map(l => `<tr><td>${l.category}</td><td>${money(l.budget)}</td><td>${money(l.actual)}</td><td>${money(l.left)}</td><td>${l.pct}%</td></tr>`).join('')}
      ${r.unbudgeted.filter(u => u.fund === fund).map(u => `<tr><td>${u.category} (not in the budget)</td><td></td><td>${money(u.actual)}</td><td></td><td></td></tr>`).join('')}
      <tr><td><strong>Total</strong></td><td><strong>${money(r.totals[fund].budget)}</strong></td><td><strong>${money(r.totals[fund].actual)}</strong></td><td><strong>${money(r.totals[fund].budget - r.totals[fund].actual)}</strong></td><td></td></tr></table>`).join('');
  function printBudget() { MXUtil.printRecord(`Budget against spending: ${fy().label}`, `<p><strong>${property().name}</strong><br>${fy().start} to ${fy().end}</p>${budgetTable(X.budgetReport(state(), fy()))}`); }

  /* ───────────── Audit pack ───────────── */
  function fundRows(f) {
    return `<div class="stat-row"><span style="color:var(--mx-secondary)">Balance at the start of the year</span><span>${money(f.opening)}</span></div>
      <div class="stat-row"><span style="color:var(--mx-secondary)">Contributions invoiced in the year</span><span>${money(f.invoiced)}</span></div>
      <div class="stat-row"><span style="color:var(--mx-secondary)">Money received</span><span style="color:var(--mx-green)">${money(f.received)}</span></div>
      <div class="stat-row"><span style="color:var(--mx-secondary)">Paid out</span><span style="color:var(--mx-red)">${money(f.paidOut)}</span></div>
      ${f.byCategory.map(c => `<div class="stat-row" style="padding-left:16px"><span style="color:var(--mx-muted);font-size:12px">${c.category}</span><span style="font-size:12px">${money(c.amount)}</span></div>`).join('')}
      <div class="stat-row"><strong style="color:var(--mx-white)">Balance at the end of the year</strong><strong style="color:var(--mx-white)">${money(f.closing)}</strong></div>`;
  }
  function renderAuditPack() {
    const root = $('auditpack-root'); if (!root) return;
    const s = state(), p = X.auditPack(s, fy());
    const ended = fy().end < today();
    root.innerHTML = `
      <div class="section-hdr">${yearPicker('renderAuditPack')}<span style="display:flex;gap:6px">
        <button class="btn btn-sm" onclick="printAuditPack()"><i class="ti ti-printer"></i> Print the pack</button>
        <button class="btn btn-sm btn-primary" onclick="downloadAuditPack()"><i class="ti ti-download"></i> Download all schedules</button></span></div>
      ${ended ? '' : `<div class="card" style="margin-bottom:14px;border-color:var(--mx-amber)"><p style="font-size:12.5px;color:var(--mx-amber)"><i class="ti ti-info-circle"></i> This financial year has not ended. The figures run to ${fy().end} but only include what has been recorded so far.</p></div>`}
      <div class="grid2" style="margin-bottom:14px">
        <div class="card"><div class="card-title"><i class="ti ti-building-bank"></i> Management fund</div>${fundRows(p.management)}</div>
        <div class="card"><div class="card-title"><i class="ti ti-building-bank"></i> Sinking fund</div>${fundRows(p.sinking)}</div>
      </div>
      <div class="grid4" style="margin-bottom:14px">
        <div class="kpi"><div class="kpi-label">Contributions unpaid at year end</div><div class="kpi-value" style="font-size:20px">${money(p.receivablesTotal)}</div><div class="kpi-sub">${p.receivables.length} unit${p.receivables.length === 1 ? '' : 's'}</div></div>
        <div class="kpi"><div class="kpi-label">Deposits held at year end</div><div class="kpi-value" style="font-size:20px">${money(p.depositsTotal)}</div><div class="kpi-sub">Owed back to residents</div></div>
        <div class="kpi"><div class="kpi-label">GST invoiced / collected</div><div class="kpi-value" style="font-size:18px">${money(p.gst.invoiced)}</div><div class="kpi-sub">${money(p.gst.collected)} collected</div></div>
        <div class="kpi"><div class="kpi-label">Bank money not yet matched</div><div class="kpi-value" style="color:${p.unmatchedBank.length ? 'var(--mx-amber)' : 'var(--mx-white)'}">${p.unmatchedBank.length}</div><div class="kpi-sub">${money(p.unmatchedBank.reduce((a, l) => a + l.amount, 0))}</div></div>
      </div>
      <div class="grid2">
        <div class="card"><div class="card-title"><i class="ti ti-alert-triangle"></i> Contributions unpaid at ${fy().end}</div>
          ${p.receivables.map(r => `<div class="stat-row"><span>${r.unit} · ${r.owner}</span><strong>${money(r.amount)}</strong></div>`).join('') || emptyState('ti-circle-check', 'Nothing unpaid', '')}</div>
        <div class="card"><div class="card-title"><i class="ti ti-list-details"></i> What the pack contains</div>
          ${[['Fund statements', 'Opening balance, money received, paid out by category, closing balance, for each fund'], ['Budget against spending', 'Each budget line with what was paid out'], ['Receipts', `${p.receipts.length} in the year`], ['Payments out of the funds', `${p.expenses.length} in the year`], ['Contributions unpaid', 'By unit, as at the year end'], ['Deposits held', 'By unit, as at the year end'], ['Contribution invoices', 'Every invoice raised in the year, with GST']].map(x => `<div class="stat-row"><span>${x[0]}</span><span style="font-size:11.5px;color:var(--mx-muted);text-align:right;max-width:60%">${x[1]}</span></div>`).join('')}</div>
      </div>
      <p style="font-size:11.5px;color:var(--mx-muted);margin-top:12px">Money received and paid out is shown when it moved (cash basis). The pack is working papers for the auditor; it is not a set of audited accounts.</p>`;
  }
  function auditSchedules() {
    const s = state(), f = fy(), p = X.auditPack(s, f), r = X.budgetReport(s, f), n = (v) => Number(v || 0).toFixed(2);
    const fundSheet = (name, x) => [[`${name} fund`, f.label], ['Balance at the start of the year', n(x.opening)], ['Contributions invoiced in the year', n(x.invoiced)], ['Money received', n(x.received)], ['Paid out', n(x.paidOut)], ...x.byCategory.map(c => ['  ' + c.category, n(c.amount)]), ['Balance at the end of the year', n(x.closing)], []];
    return [
      { name: '1-fund-statements.csv', rows: [[property().name, `${f.start} to ${f.end}`], [], ...fundSheet('Management', p.management), ...fundSheet('Sinking', p.sinking), ['GST invoiced', n(p.gst.invoiced)], ['GST collected', n(p.gst.collected)], ['Late interest charged', n(p.interestCharged)]] },
      { name: '2-budget-against-spending.csv', rows: [['Fund', 'Category', 'Budget', 'Paid out', 'Left'], ...r.lines.map(l => [l.fund, l.category, n(l.budget), n(l.actual), n(l.left)]), ...r.unbudgeted.map(u => [u.fund, u.category + ' (not in the budget)', '', n(u.actual), ''])] },
      { name: '3-receipts.csv', rows: [['Date', 'Unit', 'Amount', 'How paid', 'Reference', 'Applied to', 'Credit kept'], ...p.receipts.map(x => [x.date, x.unit, n(x.amount), x.method, x.ref || '', (x.applied || []).map(a => `${a.no} ${n(a.amount)}`).join('; '), n(x.credit)])] },
      { name: '4-payments-out.csv', rows: [['Date', 'Fund', 'Category', 'Paid to', 'What for', 'Amount'], ...p.expenses.map(e => [e.date, e.fund, e.category || '', e.payee, e.desc || '', n(e.amount)])] },
      { name: '5-contributions-unpaid.csv', rows: [['Unit', 'Owner', `Unpaid at ${f.end}`], ...p.receivables.map(x => [x.unit, x.owner, n(x.amount)]), ['Total', '', n(p.receivablesTotal)]] },
      { name: '6-deposits-held.csv', rows: [['Unit', 'For', 'Details', 'Taken on', 'Amount'], ...p.deposits.map(d => [d.unit, d.kind, d.desc, d.takenOn, n(d.amount)]), ['Total', '', '', '', n(p.depositsTotal)]] },
      { name: '7-contribution-invoices.csv', rows: [['Invoice', 'Unit', 'Period', 'Issued', 'Due', 'Management', 'Sinking', 'GST', 'Interest', 'Total', 'Paid to date'], ...(s.levyInvoices || []).filter(i => i.issued >= f.start && i.issued <= f.end).map(i => [i.no, i.unit, i.period, i.issued, i.due, n(i.mgmt), n(i.sink), n(i.gst), n(i.interest), n(X.invoiceTotal(i)), n(i.paid)])] },
    ];
  }
  function downloadAuditPack() {
    const files = auditSchedules().map(x => ({ name: x.name, content: '\ufeff' + X.toCsv(x.rows) + '\n' }));
    save(`audit-pack-${property().name.replace(/[^A-Za-z0-9]+/g, '-')}-${fy().label.replace(/[^A-Za-z0-9]+/g, '-')}.zip`, X.zipStore(files), 'application/zip');
    ok(`${files.length} schedules downloaded as one zip file`);
  }
  function printAuditPack() {
    const s = state(), f = fy(), p = X.auditPack(s, f);
    const fundT = (name, x) => `<p><strong>${name} fund</strong></p><table><tr><td>Balance at the start of the year</td><td>${money(x.opening)}</td></tr><tr><td>Contributions invoiced in the year</td><td>${money(x.invoiced)}</td></tr><tr><td>Money received</td><td>${money(x.received)}</td></tr>
      ${x.byCategory.map(c => `<tr><td>Paid out: ${c.category}</td><td>${money(c.amount)}</td></tr>`).join('')}<tr><td>Total paid out</td><td>${money(x.paidOut)}</td></tr><tr><td><strong>Balance at the end of the year</strong></td><td><strong>${money(x.closing)}</strong></td></tr></table>`;
    MXUtil.printRecord(`Audit pack: ${f.label}`, `<p><strong>${property().name}</strong><br>${property().address}<br>${f.start} to ${f.end}. Cash basis. Working papers, not audited accounts.</p>
      ${fundT('Management', p.management)}${fundT('Sinking', p.sinking)}
      <p><strong>GST</strong>: ${money(p.gst.invoiced)} invoiced, ${money(p.gst.collected)} collected. <strong>Late interest charged</strong>: ${money(p.interestCharged)}.</p>
      <p><strong>Budget against spending</strong></p>${budgetTable(X.budgetReport(s, f))}
      <p><strong>Contributions unpaid at ${f.end}</strong></p><table><tr><th>Unit</th><th>Owner</th><th>Unpaid</th></tr>${p.receivables.map(r => `<tr><td>${r.unit}</td><td>${r.owner}</td><td>${money(r.amount)}</td></tr>`).join('')}<tr><td colspan="2"><strong>Total</strong></td><td><strong>${money(p.receivablesTotal)}</strong></td></tr></table>
      <p><strong>Deposits held at ${f.end}</strong></p><table><tr><th>Unit</th><th>For</th><th>Taken on</th><th>Amount</th></tr>${p.deposits.map(d => `<tr><td>${d.unit}</td><td>${d.kind}: ${d.desc}</td><td>${d.takenOn}</td><td>${money(d.amount)}</td></tr>`).join('')}<tr><td colspan="3"><strong>Total</strong></td><td><strong>${money(p.depositsTotal)}</strong></td></tr></table>
      <p><strong>Payments out of the funds</strong></p><table><tr><th>Date</th><th>Fund</th><th>Category</th><th>Paid to</th><th>Amount</th></tr>${p.expenses.map(e => `<tr><td>${e.date}</td><td>${e.fund}</td><td>${e.category || ''}</td><td>${e.payee}</td><td>${money(e.amount)}</td></tr>`).join('')}</table>
      <p><strong>Receipts</strong></p><table><tr><th>Date</th><th>Unit</th><th>How paid</th><th>Amount</th></tr>${p.receipts.map(x => `<tr><td>${x.date}</td><td>${x.unit}</td><td>${x.method}</td><td>${money(x.amount)}</td></tr>`).join('')}</table>`);
  }

  /* ───────────── InvoiceNow ───────────── */
  const supplier = () => ({ legalName: '', uen: '', gstRegNo: '', street: '', postal: '', peppolId: '', ...(state().einvoice || {}) });
  const buyerOf = (inv) => { const u = state().units.find(x => x.unit === inv.unit) || {}; return { name: u.owner || `Owner of ${inv.unit}`, street: `${inv.unit} ${property().name}`, postal: supplier().postal, peppolId: u.peppolId || '' }; };
  const fileName = (inv) => `${inv.no}.xml`;
  let einvPeriod = null;
  function renderEinvoice() {
    const root = $('einvoice-root'); if (!root) return;
    const s = state(), sup = supplier(), missing = X.einvoiceProblems(s, sup);
    const periods = [...new Set((s.levyInvoices || []).map(i => i.period))].sort((a, b) => (b.slice(3) + b.slice(0, 2)).localeCompare(a.slice(3) + a.slice(0, 2)));
    if (!periods.includes(einvPeriod)) einvPeriod = periods[0] || null;
    const list = (s.levyInvoices || []).filter(i => i.period === einvPeriod).sort((a, b) => a.unit.localeCompare(b.unit));
    const done = list.filter(i => i.einvoicedOn).length;
    root.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="card-title"><i class="ti ti-info-circle"></i> What this does, and what it does not</div>
        <p style="font-size:12.5px;color:var(--mx-secondary);line-height:1.55">ManAgeX writes each contribution invoice as an InvoiceNow file (Peppol PINT SG, the format Singapore's e-invoicing network carries). It does not send them. Sending needs an InvoiceNow access point provider accredited by IMDA: upload the files to theirs, or ask BluGraph about connecting one. The provider checks every file against the current rules before it goes out, and passes the data to IRAS where the GST InvoiceNow requirement applies to the management corporation.</p>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-title"><i class="ti ti-building"></i> The management corporation, as it appears on the e-invoice</div>
        <div class="grid2">
          <div class="form-row"><label class="form-label">Legal name</label><input class="inp" id="ei-name" value="${sup.legalName}" placeholder="e.g. The Management Corporation Strata Title Plan No. 1234"></div>
          <div class="form-row"><label class="form-label">UEN</label><input class="inp" id="ei-uen" value="${sup.uen}" placeholder="e.g. T08MC1234A"></div>
          <div class="form-row"><label class="form-label">Address</label><input class="inp" id="ei-street" value="${sup.street}"></div>
          <div class="form-row"><label class="form-label">Postal code</label><input class="inp" id="ei-postal" value="${sup.postal}"></div>
          <div class="form-row"><label class="form-label">GST registration number${X.ledgerOf(s).gstRegistered ? '' : ' (not needed: not GST-registered)'}</label><input class="inp" id="ei-gst" value="${sup.gstRegNo}"></div>
          <div class="form-row"><label class="form-label">InvoiceNow (Peppol) ID, from your access point provider</label><input class="inp" id="ei-peppol" value="${sup.peppolId}" placeholder="e.g. 0195:SGUENT08MC1234A"></div>
        </div>
        <button class="btn btn-sm btn-primary" onclick="saveEinvoiceSettings()"><i class="ti ti-device-floppy"></i> Save</button>
        ${missing.length ? `<p style="font-size:12px;color:var(--mx-amber);margin-top:10px">Still needed before files can be made: ${missing.join(', ')}.</p>` : ''}
      </div>
      <div class="card">
        <div class="card-title" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><span><i class="ti ti-file-code"></i> Contribution invoices
          <select class="inp" style="display:inline-block;width:auto;padding:4px 8px;margin-left:8px" onchange="setEinvoicePeriod(this.value)">${periods.map(p => `<option ${p === einvPeriod ? 'selected' : ''}>${p}</option>`).join('')}</select></span>
          <button class="btn btn-sm btn-primary" onclick="downloadEinvoices()" ${missing.length || !list.length ? 'disabled' : ''}><i class="ti ti-download"></i> Download all ${list.length} as one zip</button></div>
        <p style="font-size:12px;color:var(--mx-secondary);margin-bottom:8px">${done} of ${list.length} downloaded so far. An owner who is a company on InvoiceNow can be given its InvoiceNow ID so the invoice is routed to it; individual owners have none.</p>
        <div class="tbl-wrap"><table><thead><tr><th>Invoice</th><th>Unit</th><th>Owner</th><th>Before GST</th><th>GST</th><th>Owner's InvoiceNow ID</th><th>File</th><th></th></tr></thead>
        <tbody>${list.map(i => { const u = s.units.find(x => x.unit === i.unit) || {}; return `<tr><td class="mono" style="font-size:11.5px">${i.no}</td><td><span class="unit-tag">${i.unit}</span></td><td>${u.owner || ''}</td><td>${money(i.mgmt + i.sink)}</td><td>${money(i.gst)}</td>
          <td><input class="inp" style="max-width:190px;padding:5px 8px" value="${u.peppolId || ''}" placeholder="None" onchange="saveBuyerPeppol('${i.unit}', this.value)"></td>
          <td>${i.einvoicedOn ? `<span class="badge b-green">Downloaded ${i.einvoicedOn}</span>` : '<span class="badge b-gray">Not yet</span>'}</td>
          <td><button class="btn btn-sm" onclick="downloadEinvoice('${i.id}')" ${missing.length ? 'disabled' : ''}><i class="ti ti-download"></i> XML</button></td></tr>`; }).join('')
          || `<tr><td colspan="8">${emptyState('ti-file-code', 'No contribution invoices yet', 'Raise the quarter\'s contributions under Strata Ledger first.')}</td></tr>`}</tbody></table></div>
        <p style="font-size:11.5px;color:var(--mx-muted);margin-top:10px">Each file carries the management and sinking fund contributions and their GST (code ${X.ledgerOf(s).gstRegistered ? 'SR, standard-rated' : 'NG, not GST-registered'}). Late-payment interest is not included.</p>
      </div>`;
  }
  function setEinvoicePeriod(p) { einvPeriod = p; renderEinvoice(); }
  function saveEinvoiceSettings() {
    MX.set(s => { s.einvoice = { legalName: $('ei-name').value.trim(), uen: $('ei-uen').value.trim().toUpperCase(), street: $('ei-street').value.trim(), postal: $('ei-postal').value.trim(), gstRegNo: $('ei-gst').value.trim().toUpperCase(), peppolId: $('ei-peppol').value.trim() }; });
    ok('Saved'); renderEinvoice();
  }
  function saveBuyerPeppol(unit, value) { MX.set(s => { const u = s.units.find(x => x.unit === unit); if (u) u.peppolId = value.trim(); }); }
  function markEinvoiced(ids) { MX.set(s => (s.levyInvoices || []).forEach(i => { if (ids.includes(i.id)) i.einvoicedOn = today(); })); }
  function downloadEinvoice(id) {
    const inv = state().levyInvoices.find(i => i.id === id);
    save(fileName(inv), X.buildPintInvoice(state(), inv, supplier(), buyerOf(inv)), 'application/xml');
    markEinvoiced([id]); renderEinvoice();
  }
  function downloadEinvoices() {
    const list = state().levyInvoices.filter(i => i.period === einvPeriod);
    save(`invoicenow-${einvPeriod.replace(' ', '-')}.zip`, X.zipStore(list.map(i => ({ name: fileName(i), content: X.buildPintInvoice(state(), i, supplier(), buyerOf(i)) }))), 'application/zip');
    markEinvoiced(list.map(i => i.id)); ok(`${list.length} InvoiceNow files downloaded as one zip`); renderEinvoice();
  }

  Object.assign(global, {
    shiftFinanceYear, renderBudget, openBudgetLineModal, submitBudgetLine, deleteBudgetLine, copyLastBudget, applyBudgetRates, saveFyStart, printBudget,
    renderAuditPack, downloadAuditPack, printAuditPack, auditSchedules,
    renderEinvoice, setEinvoicePeriod, saveEinvoiceSettings, saveBuyerPeppol, downloadEinvoice, downloadEinvoices,
    budgetCategories: categoryList,
  });
})(window);
