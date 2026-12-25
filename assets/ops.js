/* MA portal screens for bank matching, deposits, events, the security desk, personal-data
   settings and planned maintenance. The rules are in strata-core.js; helpers openModal,
   closeModal and emptyState come from index.html. */
(function (global) {
  const X = global.MXStrata;
  const $ = (id) => document.getElementById(id);
  const money = (n) => (n < 0 ? '-$' : '$') + Math.abs(Number(n) || 0).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (id) => Number($(id).value) || 0;
  const today = () => MX.today();
  const state = () => MX.get();
  const ok = (m) => MXUtil.toast(m, 'success');
  const err = (m) => MXUtil.toast(m, 'error');
  const who = () => (MX.remote ? MX.user.displayName : 'MA office');
  const clock = () => new Date().toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' });
  const unitOptions = (sel) => state().units.map(u => `<option ${u.unit === sel ? 'selected' : ''}>${u.unit}</option>`).join('');
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ───────────── Bank matching ───────────── */
  let pending = null; // lines read from a statement, waiting for a person to confirm
  function renderBanking() {
    const root = $('banking-root'); if (!root) return;
    const s = state(), lines = s.bankLines || [], held = lines.filter(l => l.status === 'Unmatched'), giro = X.giroCollection(s);
    root.innerHTML = `
      <div class="grid4" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Statement lines posted</div><div class="kpi-value">${lines.filter(l => l.status === 'Matched').length}</div></div>
        <div class="kpi"><div class="kpi-label">Waiting to be matched</div><div class="kpi-value" style="color:${held.length ? 'var(--mx-amber)' : 'var(--mx-white)'}">${held.length}</div><div class="kpi-sub">${money(held.reduce((a, l) => a + l.amount, 0))} unidentified</div></div>
        <div class="kpi"><div class="kpi-label">Units paying by GIRO</div><div class="kpi-value">${s.units.filter(u => u.giro).length}</div></div>
        <div class="kpi"><div class="kpi-label">GIRO to collect now</div><div class="kpi-value" style="font-size:20px">${money(giro.reduce((a, g) => a + g.amount, 0))}</div></div>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-title"><i class="ti ti-file-import"></i> Read a bank statement</div>
        <p style="color:var(--mx-secondary);font-size:12.5px;margin-bottom:10px">Export the account's transactions from internet banking as CSV and choose the file. Money coming in is matched to a unit by an invoice number or unit number in the description, or by an amount equal to exactly one unit's unpaid balance. Nothing is posted until you confirm.</p>
        <input type="file" id="bk-file" accept=".csv,text/csv,text/plain" style="display:none" onchange="readBankFile(event)">
        <button class="btn btn-sm btn-primary" onclick="document.getElementById('bk-file').click()"><i class="ti ti-upload"></i> Choose statement file</button>
        <div id="bk-preview" style="margin-top:12px">${pending ? previewHtml() : ''}</div>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-title"><i class="ti ti-help-circle"></i> Money received but not yet matched</div>
        ${held.map(l => `<div class="stat-row"><div><div style="font-weight:500">${money(l.amount)} · ${l.date}</div><div style="font-size:11px;color:var(--mx-muted)">${l.desc || 'No description'} · ${l.why}</div></div>
          <div style="display:flex;gap:6px"><select class="inp" id="bk-as-${l.id}" style="max-width:120px;padding:5px 8px">${unitOptions()}</select><button class="btn btn-sm btn-primary" onclick="assignHeldLine('${l.id}')">Post to unit</button></div></div>`).join('') || emptyState('ti-circle-check', 'Every line received has been matched', '')}
      </div>
      <div class="grid2">
        <div class="card">
          <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-building-bank"></i> GIRO collection list</span><button class="btn btn-sm" onclick="exportGiro()" ${giro.length ? '' : 'disabled'}><i class="ti ti-download"></i> Download CSV</button></div>
          ${giro.map(g => `<div class="stat-row"><span>${g.unit} · ${g.owner}</span><strong>${money(g.amount)}</strong></div>`).join('') || emptyState('ti-building-bank', 'Nothing to collect by GIRO', 'Units flagged for GIRO appear here when they owe contributions.')}
          <div style="font-size:11.5px;color:var(--mx-muted);margin:10px 0 6px">Units paying by GIRO</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">${s.units.map(u => `<span class="badge ${u.giro ? 'b-teal' : 'b-gray'}" style="cursor:pointer" onclick="toggleGiro('${u.unit}')">${u.unit} ${u.giro ? 'GIRO' : 'off'}</span>`).join('')}</div>
          <p style="font-size:11.5px;color:var(--mx-muted);margin-top:10px">The list is a plain CSV of unit, name, amount and reference. Each bank has its own upload format, so it needs reshaping for the bank's bulk-collection service.</p>
        </div>
        <div class="card">
          <div class="card-title"><i class="ti ti-list-check"></i> Recently posted from statements</div>
          ${lines.filter(l => l.status === 'Matched').slice(0, 10).map(l => `<div class="stat-row"><div><div style="font-weight:500">${l.unit} · ${money(l.amount)}</div><div style="font-size:11px;color:var(--mx-muted)">${l.date} · ${l.why}</div></div></div>`).join('') || emptyState('ti-list-check', 'Nothing posted yet', '')}
        </div>
      </div>`;
  }
  function previewHtml() {
    const fresh = pending.filter(l => !l.duplicate);
    return `<div class="tbl-wrap"><table>
      <thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Post to unit</th><th>Why</th></tr></thead>
      <tbody>${pending.map((l, i) => `<tr style="${l.duplicate ? 'opacity:.45' : ''}"><td>${l.date}</td><td style="font-size:12px">${l.desc}</td><td>${money(l.amount)}</td>
        <td>${l.duplicate ? '—' : `<select class="inp" id="bk-u-${i}" style="max-width:130px;padding:5px 8px"><option value="">Hold for later</option>${unitOptions(l.unit)}</select>`}</td>
        <td style="font-size:11.5px;color:${l.unit ? 'var(--mx-teal)' : 'var(--mx-amber)'}">${l.why}</td></tr>`).join('')}</tbody></table></div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-sm btn-primary" onclick="postBankLines()" ${fresh.length ? '' : 'disabled'}><i class="ti ti-check"></i> Post ${fresh.length} line${fresh.length === 1 ? '' : 's'}</button>
      <button class="btn btn-sm" onclick="cancelBankPreview()">Discard</button></div>`;
  }
  function readBankFile(evt) {
    const file = evt.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = X.parseBankCsv(String(reader.result));
      if (parsed.error || !parsed.lines.length) { pending = null; err(parsed.error || 'No money-in lines were found in that file'); return renderBanking(); }
      pending = X.matchBankLines(state(), parsed.lines);
      renderBanking();
    };
    reader.readAsText(file);
  }
  function postBankLines() {
    const chosen = pending.map((l, i) => l.duplicate ? l : { ...l, unit: $('bk-u-' + i).value || null, why: $('bk-u-' + i).value && $('bk-u-' + i).value !== l.unit ? 'Chosen by hand' : ($('bk-u-' + i).value ? l.why : 'Held for later') });
    let posted = 0;
    MX.set(s => { posted = X.applyBankLines(s, chosen, MX.uid); });
    const heldCount = chosen.filter(l => !l.duplicate && !l.unit).length;
    pending = null;
    ok(`${posted} payment${posted === 1 ? '' : 's'} posted${heldCount ? `, ${heldCount} held for matching` : ''}`);
    renderBanking();
  }
  function cancelBankPreview() { pending = null; renderBanking(); }
  function assignHeldLine(id) {
    const unit = $('bk-as-' + id).value; let done = false;
    MX.set(s => { done = X.assignBankLine(s, id, unit, MX.uid); });
    done ? ok(`Posted to ${unit}`) : err('That line was already posted');
    renderBanking();
  }
  function toggleGiro(unit) { MX.set(s => { const u = s.units.find(x => x.unit === unit); if (u) u.giro = !u.giro; }); renderBanking(); }
  function exportGiro() {
    const rows = X.giroCollection(state());
    download(`giro-collection-${today()}.csv`, X.toCsv([['Unit', 'Name', 'Amount', 'Reference'], ...rows.map(g => [g.unit, g.owner, g.amount.toFixed(2), g.reference])]));
  }

  /* ───────────── Deposits ───────────── */
  const DEP_BADGE = { Held: 'b-amber', Refunded: 'b-green', Forfeited: 'b-red' };
  function renderDeposits() {
    const root = $('deposits-root'); if (!root) return;
    const s = state(), rules = s.depositRules || { facilities: {} }, due = X.depositsToCollect(s);
    const list = (s.deposits || []).slice().sort((a, b) => (b.takenOn || '').localeCompare(a.takenOn || ''));
    root.innerHTML = `
      <div class="grid4" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Deposits held</div><div class="kpi-value" style="font-size:20px">${money(X.depositsHeld(s))}</div><div class="kpi-sub">Owed back to residents</div></div>
        <div class="kpi"><div class="kpi-label">Still to collect</div><div class="kpi-value" style="color:${due.length ? 'var(--mx-amber)' : 'var(--mx-white)'}">${due.length}</div></div>
        <div class="kpi"><div class="kpi-label">Refunded</div><div class="kpi-value" style="font-size:20px">${money(list.reduce((a, d) => a + (d.refunded || 0), 0))}</div></div>
        <div class="kpi"><div class="kpi-label">Kept for damage or breach</div><div class="kpi-value" style="font-size:20px">${money(list.reduce((a, d) => a + (d.deduction || 0), 0))}</div></div>
      </div>
      ${due.length ? `<div class="card" style="margin-bottom:14px"><div class="card-title"><i class="ti ti-alert-circle"></i> Deposit not yet collected</div>
        ${due.map(d => `<div class="stat-row"><div><div style="font-weight:500">${d.unit} · ${d.kind} · ${money(d.amount)}</div><div style="font-size:11px;color:var(--mx-muted)">${d.desc}</div></div><button class="btn btn-sm btn-primary" onclick="collectDeposit('${d.refId}')">Record as collected</button></div>`).join('')}</div>` : ''}
      <div class="card" style="margin-bottom:14px">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-wallet"></i> Deposits</span><button class="btn btn-sm" onclick="openDepositModal()"><i class="ti ti-plus"></i> Record a deposit</button></div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Unit</th><th>For</th><th>Amount</th><th>Taken</th><th>Status</th><th></th></tr></thead>
          <tbody>${list.map(d => `<tr><td><span class="unit-tag">${d.unit}</span></td><td><div>${d.kind}</div><div style="font-size:11px;color:var(--mx-muted)">${d.desc || ''}</div></td><td>${money(d.amount)}</td><td>${d.takenOn || ''}</td>
            <td><span class="badge ${DEP_BADGE[d.status] || 'b-gray'}">${d.status}</span>${d.status !== 'Held' ? `<div style="font-size:11px;color:var(--mx-muted);margin-top:3px">${money(d.refunded || 0)} back${d.deduction ? ', ' + money(d.deduction) + ' kept' : ''} · ${d.settledOn || ''}</div>` : ''}</td>
            <td>${d.status === 'Held' ? `<button class="btn btn-sm btn-primary" onclick="openRefundModal('${d.id}')">Refund</button>` : `<button class="btn btn-sm" onclick="printDeposit('${d.id}')"><i class="ti ti-printer"></i></button>`}</td></tr>`).join('')
            || `<tr><td colspan="6">${emptyState('ti-wallet', 'No deposits recorded', '')}</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="card-title"><i class="ti ti-adjustments"></i> What carries a deposit</div>
        <div class="grid2">
          <div class="form-row"><label class="form-label">Renovation works ($)</label><input class="inp" id="dr-reno" type="number" min="0" value="${rules.renovation || 0}"></div>
          <div class="form-row"><label class="form-label">Moving in or out ($)</label><input class="inp" id="dr-move" type="number" min="0" value="${rules.moving || 0}"></div>
          ${s.facilities.map((f, i) => `<div class="form-row"><label class="form-label">${f.name} ($ per booking)</label><input class="inp" id="dr-f-${i}" type="number" min="0" value="${(rules.facilities || {})[f.name] || 0}"></div>`).join('')}
        </div>
        <button class="btn btn-sm btn-primary" onclick="saveDepositRules()"><i class="ti ti-device-floppy"></i> Save</button>
      </div>`;
  }
  function saveDepositRules() {
    MX.set(s => { s.depositRules = { renovation: num('dr-reno'), moving: num('dr-move'), facilities: Object.fromEntries(s.facilities.map((f, i) => [f.name, num('dr-f-' + i)])) }; });
    ok('Deposit amounts saved'); renderDeposits();
  }
  function collectDeposit(refId) {
    const d = X.depositsToCollect(state()).find(x => x.refId === refId); if (!d) return;
    MX.set(s => { s.deposits = s.deposits || []; s.deposits.push({ id: MX.uid('dp'), ...d, status: 'Held', takenOn: today(), method: 'PayNow' }); });
    ok(`${money(d.amount)} deposit recorded for ${d.unit}`); renderDeposits();
  }
  function openDepositModal() {
    openModal('Record a deposit', `
      <div class="form-row"><label class="form-label">Unit</label><select class="inp" id="dp-unit">${unitOptions()}</select></div>
      <div class="form-row"><label class="form-label">For</label><select class="inp" id="dp-kind"><option>Renovation</option><option>Facility booking</option><option>Moving in or out</option><option>Access card</option><option>Other</option></select></div>
      <div class="form-row"><label class="form-label">Details</label><input class="inp" id="dp-desc" placeholder="e.g. Lift padding for move on 3 Jan"></div>
      <div class="grid2"><div class="form-row"><label class="form-label">Amount ($)</label><input class="inp" id="dp-amount" type="number" min="0" step="0.01"></div>
      <div class="form-row"><label class="form-label">How it was paid</label><select class="inp" id="dp-method"><option>PayNow</option><option>Cheque</option><option>Cash</option><option>Bank transfer</option></select></div></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitDeposit()">Record deposit</button>`);
  }
  function submitDeposit() {
    if (!(num('dp-amount') > 0) || !$('dp-unit').value) return err('Choose the unit and enter the amount');
    MX.set(s => { s.deposits = s.deposits || []; s.deposits.push({ id: MX.uid('dp'), refId: MX.uid('manual'), unit: $('dp-unit').value, kind: $('dp-kind').value, desc: $('dp-desc').value.trim(), amount: num('dp-amount'), status: 'Held', takenOn: today(), method: $('dp-method').value }); });
    closeModal(); ok('Deposit recorded'); renderDeposits();
  }
  function openRefundModal(id) {
    const d = state().deposits.find(x => x.id === id);
    openModal(`Refund deposit: ${d.unit}`, `
      <p style="font-size:12.5px;color:var(--mx-secondary);margin-bottom:10px">${d.kind} · ${d.desc || ''} · ${money(d.amount)} held since ${d.takenOn}</p>
      <div class="form-row"><label class="form-label">Amount kept for damage or breach ($)</label><input class="inp" id="rf-keep" type="number" min="0" max="${d.amount}" step="0.01" value="0"></div>
      <div class="form-row"><label class="form-label">Reason, if anything is kept</label><input class="inp" id="rf-note" placeholder="e.g. Lift lobby tile chipped"></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitRefund('${id}')">Settle deposit</button>`);
  }
  function submitRefund(id) {
    if (num('rf-keep') > 0 && !$('rf-note').value.trim()) return err('Say why part of the deposit is kept');
    MX.set(s => X.settleDeposit(s.deposits.find(x => x.id === id), num('rf-keep'), $('rf-note').value.trim(), today()));
    closeModal(); ok('Deposit settled'); renderDeposits();
  }
  function printDeposit(id) {
    const d = state().deposits.find(x => x.id === id);
    MXUtil.printRecord(`Deposit settlement: Unit ${d.unit}`, `<table>
      <tr><th>For</th><td>${d.kind}: ${d.desc || ''}</td></tr><tr><th>Deposit taken</th><td>${money(d.amount)} on ${d.takenOn}</td></tr>
      <tr><th>Kept</th><td>${money(d.deduction || 0)}${d.note ? ' (' + d.note + ')' : ''}</td></tr><tr><th>Refunded</th><td>${money(d.refunded || 0)} on ${d.settledOn}</td></tr></table>
      <p>Received by: ______________________ &nbsp; Date: ______________</p>`);
  }

  /* ───────────── Events (on the announcements page) ───────────── */
  function renderEvents() {
    const root = $('events-root'); if (!root) return;
    const list = (state().events || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    root.innerHTML = `<div class="section-hdr" style="margin-top:18px"><div class="section-hdr-title">Events</div><button class="btn btn-sm btn-primary" onclick="openEventModal()"><i class="ti ti-plus"></i> Add event</button></div>
      <div class="card">${list.map(e => `<div class="stat-row"><div><div style="font-weight:500">${e.title} ${e.date < today() ? '<span class="badge b-gray" style="margin-left:6px">Past</span>' : ''}</div><div style="font-size:11px;color:var(--mx-muted)">${e.date}${e.time ? ', ' + e.time : ''}${e.venue ? ' · ' + e.venue : ''}${e.desc ? ' · ' + e.desc : ''}</div></div><button class="btn btn-sm btn-danger" onclick="deleteEvent('${e.id}')">Remove</button></div>`).join('') || emptyState('ti-calendar-event', 'No events yet', 'Events appear on the residents\' notice board.')}</div>`;
  }
  function openEventModal() {
    openModal('Add an event', `
      <div class="form-row"><label class="form-label">Title</label><input class="inp" id="ev-title" placeholder="e.g. Mid-autumn lantern walk"></div>
      <div class="grid2"><div class="form-row"><label class="form-label">Date</label><input class="inp" id="ev-date" type="date" value="${today()}"></div>
      <div class="form-row"><label class="form-label">Time</label><input class="inp" id="ev-time" placeholder="e.g. 7:00pm"></div></div>
      <div class="form-row"><label class="form-label">Where</label><input class="inp" id="ev-venue" placeholder="e.g. Pool deck"></div>
      <div class="form-row"><label class="form-label">Details</label><input class="inp" id="ev-desc"></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitEvent()">Add event</button>`);
  }
  function submitEvent() {
    if (!$('ev-title').value.trim() || !$('ev-date').value) return err('Enter the title and date');
    MX.set(s => { s.events = s.events || []; s.events.push({ id: MX.uid('ev'), title: $('ev-title').value.trim(), date: $('ev-date').value, time: $('ev-time').value.trim(), venue: $('ev-venue').value.trim(), desc: $('ev-desc').value.trim() }); });
    closeModal(); ok('Event added to the notice board'); renderEvents();
  }
  function deleteEvent(id) { MX.set(s => { s.events = s.events.filter(e => e.id !== id); }); renderEvents(); }

  /* ───────────── Security desk: incidents and guard rounds ───────────── */
  let round = null; // the round being walked right now, on this screen only
  function renderSecurityOps() {
    const root = $('security-ops-root'); if (!root) return;
    const s = state(), incidents = (s.incidents || []).slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    const points = s.patrolPoints || [], rounds = s.patrolRounds || [];
    const manager = !MX.remote || MX.user.role !== 'security';
    root.innerHTML = securityMovesHtml() + `
      <div class="card" style="margin-bottom:14px">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-alert-octagon"></i> Incident reports <span class="badge b-amber" style="margin-left:6px">${incidents.filter(i => i.status !== 'Closed').length} open</span></span>
          <button class="btn btn-sm btn-primary" onclick="openIncidentModal()"><i class="ti ti-plus"></i> Report an incident</button></div>
        ${incidents.slice(0, 12).map(i => `<div class="stat-row" style="align-items:flex-start;gap:10px"><div style="flex:1"><div style="font-weight:500">${i.category} · ${i.location}</div>
          <div style="font-size:12px;color:var(--mx-secondary);margin-top:2px">${i.desc}</div>
          <div style="font-size:11px;color:var(--mx-muted);margin-top:3px">${i.date}, ${i.time} · ${i.reportedBy}${i.action ? ' · Action: ' + i.action : ''}</div></div>
          <div style="display:flex;gap:6px;align-items:center"><span class="badge ${i.status === 'Closed' ? 'b-gray' : 'b-amber'}">${i.status}</span>
          ${i.status !== 'Closed' ? `<button class="btn btn-sm" onclick="closeIncident('${i.id}')">Close</button>` : ''}<button class="btn btn-sm" onclick="printIncident('${i.id}')"><i class="ti ti-printer"></i></button></div></div>`).join('') || emptyState('ti-shield-check', 'No incidents reported', '')}
      </div>
      <div class="card">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-route"></i> Guard rounds</span>
          ${round ? '' : `<button class="btn btn-sm btn-primary" onclick="startRound()" ${points.length ? '' : 'disabled'}><i class="ti ti-player-play"></i> Start a round</button>`}</div>
        ${round ? `<p style="font-size:12.5px;color:var(--mx-secondary);margin-bottom:8px">Round started ${round.startedAt}. Tick each point as you reach it.</p>
          ${points.map(p => `<div class="stat-row"><span>${p.name}</span>${round.checks[p.id] ? `<span class="badge b-green">${round.checks[p.id]}</span>` : `<button class="btn btn-sm btn-primary" onclick="checkPoint('${p.id}')">Reached</button>`}</div>`).join('')}
          <div class="form-row" style="margin-top:10px"><input class="inp" id="rd-note" placeholder="Anything to note? (optional)"></div>
          <button class="btn btn-sm btn-success" onclick="finishRound()"><i class="ti ti-check"></i> Finish round</button>` : ''}
        <div style="font-size:11.5px;color:var(--mx-muted);margin:12px 0 6px">Recent rounds</div>
        ${rounds.slice(0, 6).map(r => { const done = Object.keys(r.checks || {}).length; return `<div class="stat-row"><div><div style="font-weight:500">${r.date} · ${r.startedAt} to ${r.finishedAt}</div><div style="font-size:11px;color:var(--mx-muted)">${r.by}${r.note ? ' · ' + r.note : ''}</div></div><span class="badge ${done >= points.length ? 'b-green' : 'b-amber'}">${done} of ${points.length} points</span></div>`; }).join('') || emptyState('ti-route', 'No rounds recorded yet', '')}
        ${manager ? `<div style="font-size:11.5px;color:var(--mx-muted);margin:12px 0 6px">Points on the round</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${points.map(p => `<span class="badge b-blue" style="cursor:pointer" title="Remove" onclick="removePatrolPoint('${p.id}')">${p.name} ×</span>`).join('')}
          <input class="inp" id="pp-new" placeholder="Add a point" style="max-width:170px;padding:5px 8px"><button class="btn btn-sm" onclick="addPatrolPoint()">Add</button></div>` : ''}
      </div>`;
  }
  function openIncidentModal() {
    openModal('Report an incident', `
      <div class="grid2"><div class="form-row"><label class="form-label">Kind</label><select class="inp" id="in-cat"><option>Noise</option><option>Damage</option><option>Theft or loss</option><option>Trespass</option><option>Injury</option><option>Fire or smoke</option><option>Vehicle</option><option>Shift note</option><option>Other</option></select></div>
      <div class="form-row"><label class="form-label">Where</label><input class="inp" id="in-loc" placeholder="e.g. Car park B1"></div></div>
      <div class="form-row"><label class="form-label">What happened</label><textarea class="inp" id="in-desc" rows="3"></textarea></div>
      <div class="form-row"><label class="form-label">Action taken</label><input class="inp" id="in-action" placeholder="Optional"></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitIncident()">Save report</button>`);
  }
  function submitIncident() {
    if (!$('in-desc').value.trim()) return err('Describe what happened');
    MX.set(s => { s.incidents = s.incidents || []; s.incidents.push({ id: MX.uid('in'), date: today(), time: clock(), category: $('in-cat').value, location: $('in-loc').value.trim() || 'Not stated', desc: $('in-desc').value.trim(), reportedBy: who(), status: 'Open', action: $('in-action').value.trim() }); });
    closeModal(); ok('Incident reported'); renderSecurityOps();
  }
  function closeIncident(id) {
    const action = prompt('What was done to close this incident?'); if (action === null) return;
    MX.set(s => { const i = s.incidents.find(x => x.id === id); i.status = 'Closed'; if (action.trim()) i.action = action.trim(); });
    renderSecurityOps();
  }
  function printIncident(id) {
    const i = state().incidents.find(x => x.id === id);
    MXUtil.printRecord(`Incident report: ${i.category}`, `<table><tr><th>When</th><td>${i.date}, ${i.time}</td></tr><tr><th>Where</th><td>${i.location}</td></tr><tr><th>Reported by</th><td>${i.reportedBy}</td></tr><tr><th>What happened</th><td>${i.desc}</td></tr><tr><th>Action taken</th><td>${i.action || ''}</td></tr><tr><th>Status</th><td>${i.status}</td></tr></table><p>Signature: ______________________</p>`);
  }
  function startRound() { round = { startedAt: clock(), checks: {} }; renderSecurityOps(); }
  function checkPoint(id) { round.checks[id] = clock(); renderSecurityOps(); }
  function finishRound() {
    const note = $('rd-note').value.trim(), missed = (state().patrolPoints || []).length - Object.keys(round.checks).length;
    if (missed > 0 && !note) return err(`${missed} point${missed === 1 ? ' was' : 's were'} not reached. Add a note saying why.`);
    const r = round; round = null;
    MX.set(s => { s.patrolRounds = s.patrolRounds || []; s.patrolRounds.unshift({ id: MX.uid('pr'), date: today(), startedAt: r.startedAt, finishedAt: clock(), by: who(), checks: r.checks, note }); });
    ok('Round recorded'); renderSecurityOps();
  }
  function addPatrolPoint() { const name = $('pp-new').value.trim(); if (!name) return; MX.set(s => { s.patrolPoints = s.patrolPoints || []; s.patrolPoints.push({ id: MX.uid('pp'), name }); }); renderSecurityOps(); }
  function removePatrolPoint(id) { if (!confirm('Remove this point from the round?')) return; MX.set(s => { s.patrolPoints = s.patrolPoints.filter(p => p.id !== id); }); renderSecurityOps(); }

  /* ───────────── Personal data and account activity (in Settings) ───────────── */
  async function renderPrivacy() {
    const root = $('privacy-root'); if (!root) return;
    const p = X.privacyOf(state());
    root.innerHTML = `<div class="card" style="margin-bottom:14px">
      <div class="card-title"><i class="ti ti-shield-lock"></i> Personal data</div>
      <div class="form-row"><label class="form-label">Keep visitor passes and gate log lines for (days; 0 keeps them indefinitely)</label><input class="inp" id="pv-days" type="number" min="0" value="${p.visitorRetentionDays}" style="max-width:140px"></div>
      <div class="form-row"><label style="display:flex;gap:6px;align-items:center;font-size:12.5px"><input type="checkbox" id="pv-id" ${p.collectId ? 'checked' : ''}> Take an identity number from walk-in visitors (only the last 4 characters are kept)</label></div>
      <div class="form-row"><label class="form-label">Why an identity number is needed here</label><input class="inp" id="pv-reason" value="${p.idReason || ''}" placeholder="Required before the switch above can be turned on"></div>
      <p style="font-size:11.5px;color:var(--mx-muted);margin-bottom:10px">PDPC's guidance for management corporations is that a visitor's name and contact number are normally enough, and an identity number should be taken only where there is a real need. ${MX.remote ? 'Older records are removed by the server once a day.' : 'On the server version, older records are removed automatically once a day.'}</p>
      <button class="btn btn-sm btn-primary" onclick="savePrivacy()"><i class="ti ti-device-floppy"></i> Save</button>
    </div><div class="card" id="audit-card" style="display:none;margin-bottom:14px"></div>`;
    if (!MX.remote || MX.user.role === 'security') return;
    try {
      const { entries } = await MX.api('GET', '/api/audit');
      const card = $('audit-card'); card.style.display = '';
      card.innerHTML = `<div class="card-title"><i class="ti ti-history"></i> Sign-ins and account changes</div>
        <div class="tbl-wrap" style="max-height:320px;overflow-y:auto"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
        <tbody>${entries.map(e => `<tr><td style="font-size:12px;white-space:nowrap">${new Date(e.at).toLocaleString('en-SG', { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${e.actor}<div style="font-size:11px;color:var(--mx-muted)">${e.role}</div></td><td>${e.action}</td><td style="font-size:12px">${e.detail}</td></tr>`).join('') || `<tr><td colspan="4">${emptyState('ti-history', 'Nothing recorded yet', '')}</td></tr>`}</tbody></table></div>`;
    } catch (e) { /* the list is a convenience; settings still work without it */ }
  }
  function savePrivacy() {
    if ($('pv-id').checked && !$('pv-reason').value.trim()) return err('Say why an identity number is needed before switching it on');
    MX.set(s => { s.privacy = { visitorRetentionDays: Math.max(0, Math.round(num('pv-days'))), collectId: $('pv-id').checked, idReason: $('pv-reason').value.trim() }; });
    ok('Personal data settings saved'); renderPrivacy(); applyIdPolicy();
  }
  /* Show or hide the identity-number box on the walk-in form to follow the setting. */
  function applyIdPolicy() {
    const input = $('wi-id'); if (!input) return;
    const on = X.privacyOf(state()).collectId;
    input.closest('.form-row').style.display = on ? '' : 'none';
    input.placeholder = 'Only the last 4 characters are kept';
    if (!on) input.value = '';
  }

  /* ───────────── Moving in and out ───────────── */
  const MOVE_WINDOWS = ['Morning (9am to 12pm)', 'Afternoon (1pm to 5pm)'];
  const MOVE_BADGE = { 'Pending review': 'b-amber', 'Approved': 'b-green', 'Rejected': 'b-red', 'Completed': 'b-gray' };
  function moveCard(m, actions) {
    const s = state(), u = s.units.find(x => x.unit === m.unit) || {}, clash = m.status === 'Rejected' || m.status === 'Completed' ? [] : X.moveClashes(s, m);
    return `<div class="card" style="margin-bottom:12px">
      <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-truck"></i> ${m.kind} · ${m.date} <span class="unit-tag" style="margin-left:6px">${m.unit}</span></span><span class="badge ${MOVE_BADGE[m.status] || 'b-gray'}">${m.status}</span></div>
      <div class="stat-row"><span style="color:var(--mx-secondary)">Time</span><span>${m.window}</span></div>
      <div class="stat-row"><span style="color:var(--mx-secondary)">Household</span><span>${u.owner || '—'}${u.block ? ' · ' + u.block : ''}</span></div>
      <div class="stat-row"><span style="color:var(--mx-secondary)">Mover and vehicle</span><span>${m.mover || '—'}${m.plate ? ' · ' + m.plate : ''}</span></div>
      <div class="stat-row"><span style="color:var(--mx-secondary)">Contact on the day</span><span>${m.contact || '—'}</span></div>
      ${m.notes ? `<div class="stat-row"><span style="color:var(--mx-secondary)">Notes</span><span style="text-align:right;max-width:65%">${m.notes}</span></div>` : ''}
      ${m.reason ? `<div class="stat-row"><span style="color:var(--mx-secondary)">Reason given</span><span>${m.reason}</span></div>` : ''}
      ${clash.length ? `<div style="font-size:12px;color:var(--mx-amber);margin-top:8px"><i class="ti ti-alert-triangle"></i> Same building, same time: ${clash.map(c => `${c.unit} (${c.kind.toLowerCase()})`).join(', ')}. They would share the lift.</div>` : ''}
      ${actions ? `<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">${actions}</div>` : ''}</div>`;
  }
  function renderMoves() {
    const root = $('moves-root'); if (!root) return;
    const list = (state().moveRequests || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    const pendingList = list.filter(m => m.status === 'Pending review'), coming = list.filter(m => m.status === 'Approved'), past = list.filter(m => m.status === 'Rejected' || m.status === 'Completed').reverse();
    const section = (title, items, actions) => `<div class="section-hdr" style="margin-top:6px"><div class="section-hdr-title">${title} (${items.length})</div></div>${items.map(m => moveCard(m, actions(m))).join('') || `<div class="card" style="margin-bottom:12px">${emptyState('ti-truck', 'None', '')}</div>`}`;
    root.innerHTML = section('Waiting for a decision', pendingList, m => `<button class="btn btn-sm btn-success" onclick="decideMove('${m.id}','Approved')"><i class="ti ti-check"></i> Approve</button><button class="btn btn-sm btn-danger" onclick="decideMove('${m.id}','Rejected')"><i class="ti ti-x"></i> Reject</button>`)
      + section('Approved and coming up', coming, m => `<button class="btn btn-sm btn-success" onclick="decideMove('${m.id}','Completed')">Mark completed</button><button class="btn btn-sm" onclick="printMove('${m.id}')"><i class="ti ti-printer"></i> Print permit</button>`)
      + section('Finished or rejected', past.slice(0, 8), () => '')
      + `<p style="font-size:11.5px;color:var(--mx-muted)">Approved moves appear on the Security Dashboard for the fortnight before the day. A moving deposit, if one is set under Finance → Deposits, shows there as still to collect.</p>`;
  }
  function decideMove(id, status) {
    let reason = '';
    if (status === 'Rejected') { reason = prompt('Reason for rejecting (shown to the resident):'); if (reason === null) return; }
    MX.set(s => { const m = s.moveRequests.find(x => x.id === id); m.status = status; if (reason) m.reason = reason.trim(); m.decidedOn = today(); });
    ok(status === 'Approved' ? 'Move approved; security can now see it' : status === 'Completed' ? 'Move marked completed' : 'Move rejected');
    renderMoves(); if (global.renderNav) global.renderNav();
  }
  function openMoveModal() {
    openModal('Record a move', `
      <div class="grid2"><div class="form-row"><label class="form-label">Unit</label><select class="inp" id="mv-unit">${unitOptions()}</select></div>
      <div class="form-row"><label class="form-label">Moving</label><select class="inp" id="mv-kind"><option>Move in</option><option>Move out</option></select></div>
      <div class="form-row"><label class="form-label">Date</label><input class="inp" id="mv-date" type="date" value="${X.addDays(today(), 7)}"></div>
      <div class="form-row"><label class="form-label">Time</label><select class="inp" id="mv-window">${MOVE_WINDOWS.map(w => `<option>${w}</option>`).join('')}</select></div>
      <div class="form-row"><label class="form-label">Mover</label><input class="inp" id="mv-mover" placeholder="Company, or self-move"></div>
      <div class="form-row"><label class="form-label">Lorry plate</label><input class="inp" id="mv-plate" placeholder="Optional"></div></div>
      <div class="form-row"><label class="form-label">Contact on the day</label><input class="inp" id="mv-contact" placeholder="+65 XXXX XXXX"></div>
      <div class="form-row"><label class="form-label">Notes</label><input class="inp" id="mv-notes" placeholder="e.g. piano; needs lift padding"></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitMove()">Record as approved</button>`);
  }
  function submitMove() {
    if (!$('mv-unit').value || !$('mv-date').value) return err('Choose the unit and the date');
    MX.set(s => { s.moveRequests = s.moveRequests || []; s.moveRequests.push({ id: MX.uid('mv'), unit: $('mv-unit').value, kind: $('mv-kind').value, date: $('mv-date').value, window: $('mv-window').value, mover: $('mv-mover').value.trim(), plate: $('mv-plate').value.trim().toUpperCase(), contact: $('mv-contact').value.trim(), notes: $('mv-notes').value.trim(), status: 'Approved', submitted: today(), decidedOn: today() }); });
    closeModal(); ok('Move recorded; security can now see it'); renderMoves();
  }
  function printMove(id) {
    const m = state().moveRequests.find(x => x.id === id), u = state().units.find(x => x.unit === m.unit) || {};
    MXUtil.printRecord(`${m.kind} permit: Unit ${m.unit}`, `<table><tr><th>Unit</th><td>${m.unit}${u.block ? ' (' + u.block + ')' : ''}</td></tr><tr><th>Household</th><td>${u.owner || ''}</td></tr><tr><th>Date and time</th><td>${m.date}, ${m.window}</td></tr>
      <tr><th>Mover</th><td>${m.mover || ''}</td></tr><tr><th>Lorry plate</th><td>${m.plate || ''}</td></tr><tr><th>Contact on the day</th><td>${m.contact || ''}</td></tr><tr><th>Notes</th><td>${m.notes || ''}</td></tr></table>
      <p>Show this permit at the gate. Use the service lift only, keep lift padding in place, and clear all packing material from common areas.</p><p>Approved for the Management Corporation: ______________________</p>`);
  }
  function securityMovesHtml() {
    const s = state(), list = X.movesAhead(s, today());
    return `<div class="card" style="margin-bottom:14px"><div class="card-title"><i class="ti ti-truck"></i> Moving in and out, next 14 days</div>
      ${list.map(m => { const u = s.units.find(x => x.unit === m.unit) || {}; return `<div class="stat-row"><div><div style="font-weight:500">${m.kind} · ${m.unit}${u.block ? ' · ' + u.block : ''} ${m.date === today() ? '<span class="badge b-amber" style="margin-left:6px">Today</span>' : ''}</div>
        <div style="font-size:11px;color:var(--mx-muted)">${m.date}, ${m.window} · ${m.mover || 'Mover not stated'}${m.plate ? ' · ' + m.plate : ''}${m.contact ? ' · ' + m.contact : ''}${m.notes ? ' · ' + m.notes : ''}</div></div></div>`; }).join('') || emptyState('ti-truck', 'No approved moves in the next 14 days', '')}</div>`;
  }

  /* ───────────── Towers and blocks (in Settings) ───────────── */
  function renderBlocks() {
    const root = $('blocks-root'); if (!root) return;
    const s = state(), list = s.blocks || [];
    root.innerHTML = `<div class="card" style="margin-bottom:14px">
      <div class="card-title"><i class="ti ti-building-skyscraper"></i> Towers and blocks</div>
      <p style="color:var(--mx-secondary);font-size:12.5px;margin-bottom:10px">List each building on the estate and say whether it is a tower or a block; an estate can have both. Units are then added to a building, notices can be sent to one building, and with more than one building the building name goes in front of the unit number (for example "Blk 511 #01-80").</p>
      ${list.map(b => { const n = s.units.filter(u => u.block === X.blockLabel(b)).length; return `<div class="stat-row"><div><span class="badge ${b.kind === 'Block' ? 'b-blue' : 'b-teal'}">${b.kind}</span> <strong style="margin-left:6px">${X.blockLabel(b)}</strong> <span style="font-size:11.5px;color:var(--mx-muted);margin-left:8px">${b.floors ? b.floors + ' floors · ' : ''}${n} unit${n === 1 ? '' : 's'} on record</span></div>
        <button class="btn btn-sm btn-danger" onclick="removeBlock('${b.id}')" ${n ? 'disabled title="Units are recorded in this building"' : ''}>Remove</button></div>`; }).join('') || emptyState('ti-building-skyscraper', 'No buildings listed yet', 'A single-building estate can leave this empty.')}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:12px">
        <div><label class="form-label">Kind</label><select class="inp" id="blk-kind" style="width:110px"><option>Tower</option><option>Block</option></select></div>
        <div><label class="form-label">Name or number</label><input class="inp" id="blk-name" placeholder="e.g. A or 511" style="width:150px"></div>
        <div><label class="form-label">Floors</label><input class="inp" id="blk-floors" type="number" min="1" style="width:90px"></div>
        <button class="btn btn-sm btn-primary" onclick="addBlock()"><i class="ti ti-plus"></i> Add</button>
      </div></div>`;
  }
  function addBlock() {
    const name = $('blk-name').value.trim(), kind = $('blk-kind').value; if (!name) return err('Enter the tower or block name');
    const label = X.blockLabel({ kind, name });
    if ((state().blocks || []).some(b => X.blockLabel(b).toLowerCase() === label.toLowerCase())) return err(`${label} is already listed`);
    MX.set(s => { s.blocks = s.blocks || []; s.blocks.push({ id: MX.uid('bk'), kind, name, floors: Math.max(0, Math.round(num('blk-floors'))) || '' }); });
    ok(`${label} added`); renderBlocks();
  }
  function removeBlock(id) { MX.set(s => { s.blocks = s.blocks.filter(b => b.id !== id); }); renderBlocks(); }

  /* ───────────── Facilities: add, edit, close for maintenance ───────────── */
  function renderFacilityRegistry() {
    const tbody = $('facility-registry-tbody'); if (!tbody) return;
    const s = state();
    tbody.innerHTML = s.facilities.map((f, i) => {
      const shut = X.facilityClosure(f, today()), coming = X.upcomingClosures(f, today()).filter(c => c.from > today());
      const badge = f.status === 'Closed' ? '<span class="badge b-gray">Not in use</span>' : shut ? `<span class="badge b-amber">Under maintenance${shut.to ? ' until ' + shut.to : ''}</span>` : '<span class="badge b-green">Active</span>';
      return `<tr><td style="font-weight:500">${f.name}</td><td>${f.category || ''}</td><td>${f.capacity || ''}</td><td>${f.rules || ''}</td><td>${f.maxPerUnit > 0 ? f.maxPerUnit + ' bookings' : '—'}</td>
        <td>${badge}${shut && shut.reason && f.status !== 'Closed' ? `<div style="font-size:11px;color:var(--mx-muted);margin-top:3px">${shut.reason}</div>` : ''}${coming.map(c => `<div style="font-size:11px;color:var(--mx-muted);margin-top:3px">Closing ${c.from}${c.to ? ' to ' + c.to : ''}: ${c.reason} <a href="#" onclick="cancelClosure(${i},'${c.id}');return false" style="color:var(--mx-teal)">cancel</a></div>`).join('')}</td>
        <td style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-sm" onclick="openFacilityModal(${i})">Edit</button>
        ${shut && f.status !== 'Closed' ? `<button class="btn btn-sm btn-success" onclick="reopenFacility(${i})">Reopen</button>` : ''}
        ${f.status !== 'Closed' ? `<button class="btn btn-sm" onclick="openClosureModal(${i})"><i class="ti ti-tool"></i> Close for maintenance</button>` : ''}</td></tr>`;
    }).join('') || `<tr><td colspan="7">${emptyState('ti-building-community', 'No facilities yet', 'Add the first one so residents can book it.')}</td></tr>`;
  }
  function openFacilityModal(i) {
    const f = i === undefined ? { name: '', category: 'Sports', capacity: '', rules: '', maxPerUnit: 0, status: 'Active' } : state().facilities[i];
    const cats = ['Sports', 'Leisure', 'Entertainment', 'Event', 'Outdoor', 'Fitness'];
    openModal(i === undefined ? 'Add a facility' : 'Edit facility', `
      <div class="form-row"><label class="form-label">Name</label><input class="inp" id="fa-name" value="${f.name}" placeholder="e.g. Function Room B"></div>
      <div class="grid2"><div class="form-row"><label class="form-label">Category</label><select class="inp" id="fa-cat">${cats.map(c => `<option ${c === f.category ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="form-row"><label class="form-label">Capacity</label><input class="inp" id="fa-cap" value="${f.capacity || ''}" placeholder="e.g. 40 pax"></div></div>
      <div class="form-row"><label class="form-label">Booking rules shown to residents</label><input class="inp" id="fa-rules" value="${f.rules || ''}" placeholder="e.g. 2h slots · 9am–10pm"></div>
      <div class="grid2"><div class="form-row"><label class="form-label">Most bookings per unit a month (0 = no limit)</label><input class="inp" id="fa-max" type="number" min="0" value="${f.maxPerUnit || 0}"></div>
      <div class="form-row"><label class="form-label">In use?</label><select class="inp" id="fa-status"><option value="Active" ${f.status !== 'Closed' ? 'selected' : ''}>Yes</option><option value="Closed" ${f.status === 'Closed' ? 'selected' : ''}>No, taken out of use</option></select></div></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitFacility(${i === undefined ? -1 : i})">Save</button>`);
  }
  function submitFacility(i) {
    const name = $('fa-name').value.trim(); if (!name) return err('Enter the facility name');
    if (state().facilities.some((f, n) => n !== i && f.name.toLowerCase() === name.toLowerCase())) return err('Another facility already has that name');
    MX.set(s => {
      const v = { name, category: $('fa-cat').value, capacity: $('fa-cap').value.trim(), rules: $('fa-rules').value.trim(), maxPerUnit: Math.max(0, Math.round(num('fa-max'))) };
      if (i < 0) { s.facilities.push({ ...v, status: $('fa-status').value, closures: [] }); return; }
      const f = s.facilities[i], old = f.name;
      Object.assign(f, v);
      if ($('fa-status').value === 'Closed') f.status = 'Closed'; else if (f.status === 'Closed') f.status = 'Active';
      if (old !== name) { // keep bookings and the deposit amount attached to the renamed facility
        s.bookings.forEach(b => { if (b.facility === old) b.facility = name; });
        const rules = (s.depositRules || {}).facilities; if (rules && old in rules) { rules[name] = rules[old]; delete rules[old]; }
      }
    });
    closeModal(); ok('Facility saved'); renderFacilityRegistry(); if (global.renderFacilityCalendar) global.renderFacilityCalendar();
  }
  function affectedBookings(f, from, to) {
    return state().bookings.filter(b => X.facilityFor(state(), b.facility) === f && b.date >= from && (!to || b.date <= to));
  }
  function openClosureModal(i) {
    const f = state().facilities[i];
    openModal(`Close ${f.name} for maintenance`, `
      <div class="grid2"><div class="form-row"><label class="form-label">From</label><input class="inp" id="cl-from" type="date" value="${today()}" onchange="closureImpact(${i})"></div>
      <div class="form-row"><label class="form-label">Until (leave empty to keep it shut until reopened)</label><input class="inp" id="cl-to" type="date" onchange="closureImpact(${i})"></div></div>
      <div class="form-row"><label class="form-label">Reason shown to residents</label><input class="inp" id="cl-reason" placeholder="e.g. Court resurfacing"></div>
      <div id="cl-impact" style="font-size:12px;color:var(--mx-amber);margin-bottom:8px"></div>
      <div style="display:grid;gap:7px;font-size:12.5px;margin-bottom:12px">
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="cl-cancel" checked> Cancel residents' bookings that fall inside the closure</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="cl-notice" checked> Post a notice to residents</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="cl-ticket"> Raise a work order for the job</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="cl-repeat"> Add it to Planned Maintenance, repeating every <input class="inp" id="cl-months" type="number" min="1" value="12" style="width:64px;padding:4px 6px"> months</label>
      </div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitClosure(${i})">Close the facility</button>`);
    closureImpact(i);
  }
  function closureImpact(i) {
    const n = affectedBookings(state().facilities[i], $('cl-from').value || today(), $('cl-to').value).length;
    $('cl-impact').textContent = n ? `${n} booking${n === 1 ? '' : 's'} fall${n === 1 ? 's' : ''} inside this closure.` : '';
  }
  function submitClosure(i) {
    const from = $('cl-from').value || today(), to = $('cl-to').value, reason = $('cl-reason').value.trim() || 'Maintenance';
    if (to && to < from) return err('The end date is before the start date');
    const f0 = state().facilities[i], hit = affectedBookings(f0, from, to);
    const opts = { cancel: $('cl-cancel').checked, notice: $('cl-notice').checked, ticket: $('cl-ticket').checked, repeat: $('cl-repeat').checked, months: Math.max(1, num('cl-months')) };
    MX.set(s => {
      const f = s.facilities[i];
      f.closures = f.closures || []; f.closures.push({ id: MX.uid('cl'), from, to, reason });
      if (opts.cancel) { const ids = new Set(hit.map(b => b.id)); s.bookings = s.bookings.filter(b => !ids.has(b.id)); }
      if (opts.notice) s.announcements.unshift({ id: MX.uid('an'), title: `${f.name} closed for maintenance`, body: `${f.name} will be closed from ${from}${to ? ' to ' + to : ' until further notice'} for ${reason.toLowerCase()}.${opts.cancel && hit.length ? ' Bookings in this period have been cancelled.' : ''}`, priority: 'High', audience: 'All', posted: new Date(today() + 'T00:00:00Z').toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) });
      if (opts.ticket) s.maintenanceTickets.unshift({ id: MX.uid('mt'), unit: 'Common area', category: 'Facility maintenance', desc: `${f.name}: ${reason}`, priority: 'Medium', status: 'Open', vendor: '', raised: 'just now', createdAt: new Date().toISOString(), photo: null });
      if (opts.repeat) { s.pmSchedules = s.pmSchedules || []; s.pmSchedules.push({ id: MX.uid('pm'), asset: f.name, task: reason, vendor: '', months: opts.months, lastDone: '', nextDue: from }); }
    });
    closeModal(); ok(`${f0.name} will be closed${opts.cancel && hit.length ? `; ${hit.length} booking${hit.length === 1 ? '' : 's'} cancelled` : ''}`);
    renderFacilityRegistry(); if (global.renderFacilityCalendar) global.renderFacilityCalendar(); if (global.renderNav) global.renderNav();
  }
  function reopenFacility(i) {
    const yesterday = X.addDays(today(), -1);
    MX.set(s => {
      const f = s.facilities[i];
      if (f.status === 'Maintenance') f.status = 'Active';
      // End any closure that covers today; one that started today is dropped altogether.
      f.closures = (f.closures || []).filter(c => !(c.from >= today() && X.facilityClosure({ closures: [c] }, today()))).map(c => X.facilityClosure({ closures: [c] }, today()) ? { ...c, to: yesterday } : c);
    });
    ok(`${state().facilities[i].name} is open again`); renderFacilityRegistry();
  }
  function cancelClosure(i, id) { MX.set(s => { s.facilities[i].closures = s.facilities[i].closures.filter(c => c.id !== id); }); renderFacilityRegistry(); }

  /* ───────────── Planned maintenance and response-time targets ───────────── */
  const PM_BADGE = { 'Overdue': 'b-red', 'Due soon': 'b-amber', 'On track': 'b-green', 'No date': 'b-gray' };
  function renderPlanned() {
    const root = $('planned-root'); if (!root) return;
    const s = state(), sla = { ...X.DEFAULT_SLA, ...(s.slaHours || {}) }, now = new Date().toISOString();
    const list = (s.pmSchedules || []).slice().sort((a, b) => (a.nextDue || '9').localeCompare(b.nextDue || '9'));
    const timed = s.maintenanceTickets.filter(t => t.createdAt);
    const breached = timed.filter(t => X.slaState(s, t, now).breached);
    root.innerHTML = `
      <div class="grid4" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-label">Planned jobs overdue</div><div class="kpi-value" style="color:${list.some(i => X.complianceStatus(i, today()) === 'Overdue') ? 'var(--mx-red)' : 'var(--mx-white)'}">${list.filter(i => X.complianceStatus(i, today()) === 'Overdue').length}</div></div>
        <div class="kpi"><div class="kpi-label">Due within 60 days</div><div class="kpi-value">${list.filter(i => X.complianceStatus(i, today()) === 'Due soon').length}</div></div>
        <div class="kpi"><div class="kpi-label">Work orders past their target</div><div class="kpi-value" style="color:${breached.length ? 'var(--mx-red)' : 'var(--mx-white)'}">${breached.length}</div><div class="kpi-sub">of ${timed.length} timed</div></div>
        <div class="kpi"><div class="kpi-label">Assets on a schedule</div><div class="kpi-value">${new Set(list.map(i => i.asset)).size}</div></div>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-calendar-repeat"></i> Planned maintenance</span><button class="btn btn-sm" onclick="openPmModal()"><i class="ti ti-plus"></i> Add a schedule</button></div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Asset</th><th>Job</th><th>Contractor</th><th>Every</th><th>Last done</th><th>Next due</th><th>Status</th><th></th></tr></thead>
          <tbody>${list.map(i => { const st = X.complianceStatus(i, today()); return `<tr><td style="font-weight:500">${i.asset}</td><td>${i.task}</td><td>${i.vendor || '—'}</td><td>${i.months} mth</td><td>${i.lastDone || '—'}</td><td>${i.nextDue || '—'}</td><td><span class="badge ${PM_BADGE[st]}">${st}</span></td>
            <td style="display:flex;gap:6px"><button class="btn btn-sm btn-primary" onclick="raisePmTicket('${i.id}')">Raise work order</button><button class="btn btn-sm btn-success" onclick="markPmDone('${i.id}')">Done</button><button class="btn btn-sm" onclick="openPmModal('${i.id}')">Edit</button></td></tr>`; }).join('')
            || `<tr><td colspan="8">${emptyState('ti-calendar-repeat', 'No planned maintenance yet', 'Add lifts, pumps, tanks and other plant with how often each is serviced.')}</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="card-title"><i class="ti ti-clock-bolt"></i> Response-time targets for work orders</div>
        <p style="color:var(--mx-secondary);font-size:12.5px;margin-bottom:10px">Hours allowed from the moment a work order is raised until it is resolved. Each work order shows the time left, or how far over it is.</p>
        <div class="grid4">${['High', 'Medium', 'Low'].map(k => `<div class="form-row"><label class="form-label">${k} priority (hours)</label><input class="inp" id="sla-${k}" type="number" min="1" value="${sla[k]}"></div>`).join('')}</div>
        <button class="btn btn-sm btn-primary" onclick="saveSla()"><i class="ti ti-device-floppy"></i> Save targets</button>
      </div>`;
  }
  function saveSla() { MX.set(s => { s.slaHours = { High: Math.max(1, num('sla-High')), Medium: Math.max(1, num('sla-Medium')), Low: Math.max(1, num('sla-Low')) }; }); ok('Targets saved'); renderPlanned(); }
  function markPmDone(id) { MX.set(s => X.completeCompliance(s.pmSchedules.find(x => x.id === id), today())); ok('Marked done; next date moved on'); renderPlanned(); }
  function raisePmTicket(id) {
    const i = state().pmSchedules.find(x => x.id === id);
    MX.set(s => { s.maintenanceTickets.unshift({ id: MX.uid('mt'), unit: 'Common area', category: 'Planned maintenance', desc: `${i.asset}: ${i.task}`, priority: 'Medium', status: 'Open', vendor: i.vendor || '', raised: 'just now', createdAt: new Date().toISOString(), photo: null }); });
    ok('Work order raised under Maintenance'); if (global.renderNav) global.renderNav();
  }
  function openPmModal(id) {
    const i = id ? state().pmSchedules.find(x => x.id === id) : { asset: '', task: '', vendor: '', months: 3, lastDone: '', nextDue: '' };
    openModal(id ? 'Edit schedule' : 'Add a maintenance schedule', `
      <div class="form-row"><label class="form-label">Asset</label><input class="inp" id="pm-asset" value="${i.asset}" placeholder="e.g. Booster pumps"></div>
      <div class="form-row"><label class="form-label">Job</label><input class="inp" id="pm-task" value="${i.task}" placeholder="e.g. Quarterly servicing"></div>
      <div class="grid2"><div class="form-row"><label class="form-label">Contractor</label><input class="inp" id="pm-vendor" value="${i.vendor || ''}"></div>
      <div class="form-row"><label class="form-label">Repeats every (months)</label><input class="inp" id="pm-months" type="number" min="1" value="${i.months}"></div>
      <div class="form-row"><label class="form-label">Last done</label><input class="inp" id="pm-last" type="date" value="${i.lastDone}"></div>
      <div class="form-row"><label class="form-label">Next due</label><input class="inp" id="pm-next" type="date" value="${i.nextDue}"></div></div>
      <div style="display:flex;gap:8px"><button class="btn btn-primary" style="flex:1;justify-content:center" onclick="submitPm('${id || ''}')">Save</button>${id ? `<button class="btn btn-danger" onclick="deletePm('${id}')">Remove</button>` : ''}</div>`);
  }
  function submitPm(id) {
    if (!$('pm-asset').value.trim() || !$('pm-task').value.trim()) return err('Enter the asset and the job');
    const months = Math.max(1, num('pm-months')), last = $('pm-last').value;
    const v = { asset: $('pm-asset').value.trim(), task: $('pm-task').value.trim(), vendor: $('pm-vendor').value.trim(), months, lastDone: last, nextDue: $('pm-next').value || (last ? X.addMonths(last, months) : X.addMonths(today(), months)) };
    MX.set(s => { s.pmSchedules = s.pmSchedules || []; const i = s.pmSchedules.find(x => x.id === id); if (i) Object.assign(i, v); else s.pmSchedules.push({ id: MX.uid('pm'), ...v }); });
    closeModal(); renderPlanned();
  }
  function deletePm(id) { if (!confirm('Remove this schedule?')) return; MX.set(s => { s.pmSchedules = s.pmSchedules.filter(x => x.id !== id); }); closeModal(); renderPlanned(); }

  Object.assign(global, {
    renderBanking, readBankFile, postBankLines, cancelBankPreview, assignHeldLine, toggleGiro, exportGiro,
    renderDeposits, saveDepositRules, collectDeposit, openDepositModal, submitDeposit, openRefundModal, submitRefund, printDeposit,
    renderEvents, openEventModal, submitEvent, deleteEvent,
    renderSecurityOps, openIncidentModal, submitIncident, closeIncident, printIncident, startRound, checkPoint, finishRound, addPatrolPoint, removePatrolPoint,
    renderPrivacy, savePrivacy, applyIdPolicy,
    renderPlanned, saveSla, markPmDone, raisePmTicket, openPmModal, submitPm, deletePm,
    renderMoves, decideMove, openMoveModal, submitMove, printMove,
    renderBlocks, addBlock, removeBlock,
    renderFacilityRegistry, openFacilityModal, submitFacility, openClosureModal, closureImpact, submitClosure, reopenFacility, cancelClosure,
  });
})(window);
