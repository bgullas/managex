/* MA portal page for door stations: the stations themselves and who is approved for face
   entry. Server only: the photos and keys never sit in the browser's own storage. */
(function (global) {
  const $ = (id) => document.getElementById(id);
  const ok = (m) => MXUtil.toast(m, 'success');
  const err = (m) => MXUtil.toast(m, 'error');
  const when = (t) => t ? new Date(t).toLocaleString('en-SG', { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
  const BADGE = { 'Pending review': 'b-amber', 'Approved': 'b-green', 'Rejected': 'b-red' };

  async function renderDoors() {
    const root = $('doors-root'); if (!root) return;
    if (!MX.remote) { root.innerHTML = `<div class="card">${emptyState('ti-device-tablet', 'Door stations need the ManAgeX server', 'This page works on the hosted version, where door units and phones can reach each other.')}</div>`; return; }
    let data; try { data = await MX.api('GET', '/api/doors'); } catch (e) { root.innerHTML = `<div class="card"><p style="font-size:12.5px;color:var(--mx-secondary)">${e.message}</p></div>`; return; }
    const pending = data.faces.filter(f => f.status === 'Pending review'), blocks = (MX.get().blocks || []).map(b => MXStrata.blockLabel(b));
    root.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="card-title" style="justify-content:space-between"><span><i class="ti ti-device-tablet"></i> Door stations</span>
          <button class="btn btn-sm btn-primary" onclick="openDoorModal()"><i class="ti ti-plus"></i> Add a door station</button></div>
        ${data.devices.map(d => { const lock = d.lockId && data.devices.find(x => x.id === d.lockId); return `<div class="stat-row"><div><div style="font-weight:500">${d.name} <span class="badge b-gray" style="margin-left:6px">${d.kind === 'lock' ? 'Lock controller' : 'Station'}</span>${d.block ? ` <span class="badge b-blue" style="margin-left:6px">${d.block}</span>` : ''} <span class="badge ${d.online ? 'b-green' : 'b-gray'}" style="margin-left:6px">${d.online ? 'Connected' : 'Not connected'}</span></div>
          <div style="font-size:11px;color:var(--mx-muted)">Last heard from: ${when(d.lastSeen)}${d.openOnAnswer ? ' · opens when the resident answers' : ''}${lock ? ` · lock switched by ${lock.name}${lock.online ? '' : ' (not connected)'}` : ''}${d.lastOpened ? ` · lock last confirmed open: ${when(d.lastOpened)}` : ''}</div></div>
          <div style="display:flex;gap:6px"><button class="btn btn-sm btn-success" onclick="releaseDoor('${d.id}','${d.name}')"><i class="ti ti-lock-open"></i> Release door</button>${d.kind === 'station' ? `<button class="btn btn-sm" onclick="editDoor('${d.id}')">Settings</button>` : ''}<button class="btn btn-sm btn-danger" onclick="removeDoor('${d.id}','${d.name}')">Remove</button></div></div>`; }).join('')
          || emptyState('ti-device-tablet', 'No door stations yet', 'Add one, then open the door page on its tablet with the key shown.')}
        <p style="font-size:11.5px;color:var(--mx-muted);margin-top:10px">Visitors dial a unit on the station's tablet and the resident's phone rings with video. The face terminal beside it collects the approved list below and opens the lock by itself. Where a tablet is used as the station, add a lock controller first: it sits inside the building, switches the magnetic lock, and confirms each release.</p>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-title"><i class="ti ti-face-id"></i> Face entry: waiting for approval <span class="badge b-amber" style="margin-left:6px">${pending.length}</span></div>
        ${pending.map(f => faceRow(f, `<button class="btn btn-sm btn-success" onclick="decideFace('${f.id}','approve')"><i class="ti ti-check"></i> Approve</button><button class="btn btn-sm btn-danger" onclick="decideFace('${f.id}','reject')"><i class="ti ti-x"></i> Reject</button>`)).join('') || emptyState('ti-circle-check', 'Nothing waiting', '')}
        <p style="font-size:11.5px;color:var(--mx-muted);margin-top:10px">Check that the photo is a clear, recent picture of the person named, taken face-on. A rejected photo is deleted.</p>
      </div>
      <div class="card">
        <div class="card-title"><i class="ti ti-users"></i> Approved for face entry (${data.faces.filter(f => f.status === 'Approved').length})</div>
        ${data.faces.filter(f => f.status !== 'Pending review').map(f => faceRow(f, f.status === 'Approved' ? `<button class="btn btn-sm btn-danger" onclick="decideFace('${f.id}','remove')">Remove</button>` : '')).join('') || emptyState('ti-users', 'Nobody yet', 'Residents send a photo from the phone app under Face access.')}
      </div>`;
    global.__doorBlocks = blocks; global.__doorLocks = data.devices.filter(d => d.kind === 'lock'); global.__doorDevices = data.devices;
  }
  function faceRow(f, actions) {
    return `<div class="stat-row"><div style="display:flex;gap:12px;align-items:center">
      ${f.photo ? `<img src="${f.photo}" alt="" style="width:56px;height:56px;border-radius:10px;object-fit:cover;border:1px solid var(--mx-border)">` : `<div style="width:56px;height:56px;border-radius:10px;background:var(--mx-panel);display:flex;align-items:center;justify-content:center;color:var(--mx-muted)"><i class="ti ti-photo-off"></i></div>`}
      <div><div style="font-weight:500">${f.name} <span class="unit-tag" style="margin-left:6px">${f.unit}</span> <span class="badge ${BADGE[f.status] || 'b-gray'}" style="margin-left:6px">${f.status}</span></div>
      <div style="font-size:11px;color:var(--mx-muted)">Consent given ${when(f.consentAt)}${f.reason ? ' · ' + f.reason : ''}</div></div></div>
      <div style="display:flex;gap:6px">${actions}</div></div>`;
  }
  function openDoorModal() {
    openModal('Add a door station', `
      <div class="form-row"><label class="form-label">What is it?</label><select class="inp" id="dr-kind" onchange="document.getElementById('dr-lock-row').style.display = document.getElementById('dr-answer-row').style.display = this.value === 'lock' ? 'none' : ''"><option value="station">Station: the tablet or door unit visitors use</option><option value="lock">Lock controller: the relay box that switches the lock</option></select></div>
      <div class="form-row"><label class="form-label">Name shown on calls and in the gate log</label><input class="inp" id="dr-name" placeholder="e.g. Tower A lobby"></div>
      <div class="form-row" id="dr-lock-row"><label class="form-label">Lock switched by</label><select class="inp" id="dr-lock"><option value="">The station itself</option>${(global.__doorLocks || []).map(l => `<option value="${l.id}">${l.name}</option>`).join('')}</select></div>
      <div class="form-row" id="dr-answer-row"><label style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px"><input type="checkbox" id="dr-answer" style="margin-top:2px"> <span>Open as soon as the resident answers<br><span style="color:var(--mx-muted);font-size:11px">Leave off to open only when the resident taps Unlock after seeing the visitor.</span></span></label></div>
      <div class="form-row"><label class="form-label">Serves</label><select class="inp" id="dr-block"><option value="">The whole estate</option>${(global.__doorBlocks || []).map(b => `<option>${b}</option>`).join('')}</select></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="submitDoor()"><i class="ti ti-plus"></i> Add</button>`);
  }
  function editDoor(id) {
    const d = (global.__doorDevices || []).find(x => x.id === id); if (!d) return;
    openModal('Settings: ' + d.name, `
      <div class="form-row"><label class="form-label">Lock switched by</label><select class="inp" id="de-lock"><option value="">The station itself</option>${(global.__doorLocks || []).map(l => `<option value="${l.id}" ${l.id === d.lockId ? 'selected' : ''}>${l.name}</option>`).join('')}</select></div>
      <div class="form-row"><label style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px"><input type="checkbox" id="de-answer" style="margin-top:2px" ${d.openOnAnswer ? 'checked' : ''}> <span>Open as soon as the resident answers<br><span style="color:var(--mx-muted);font-size:11px">Leave off to open only when the resident taps Unlock after seeing the visitor.</span></span></label></div>
      <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="saveDoor('${d.id}')">Save</button>`);
  }
  async function saveDoor(id) {
    try { await MX.api('PATCH', '/api/doors/' + id, { lockId: $('de-lock').value, openOnAnswer: $('de-answer').checked }); closeModal(); renderDoors(); } catch (e) { err(e.message); }
  }
  async function submitDoor() {
    try {
      const kind = $('dr-kind').value;
      const out = await MX.api('POST', '/api/doors', { name: $('dr-name').value, block: $('dr-block').value, kind, lockId: kind === 'lock' ? '' : $('dr-lock').value, openOnAnswer: kind !== 'lock' && $('dr-answer').checked });
      const link = `${location.origin}/door.html#key=${out.key}`;
      openModal(kind === 'lock' ? 'Lock controller added' : 'Door station added', `
        <p style="color:var(--mx-secondary);font-size:12.5px;margin-bottom:12px">${kind === 'lock' ? 'Put this key and the server address into the lock controller.' : "Open this address once on the station's tablet."} The key is shown only now; if it is lost, remove it and add it again.</p>
        ${kind === 'lock' ? `<div class="form-row"><label class="form-label">Server address</label><input class="inp mono" style="font-size:11.5px" readonly value="${location.origin}" onclick="this.select()"></div>` : `<div class="form-row"><label class="form-label">Address for the tablet</label><input class="inp mono" style="font-size:11.5px" readonly value="${link}" onclick="this.select()"></div>`}
        <div class="form-row"><label class="form-label">${kind === 'lock' ? 'Key for the lock controller' : 'Key, for the face terminal or its installer'}</label><input class="inp mono" style="font-size:11.5px" readonly value="${out.key}" onclick="this.select()"></div>
        <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="closeModal(); renderDoors()">Done</button>`);
    } catch (e) { err(e.message); }
  }
  async function releaseDoor(id, name) {
    if (!confirm(`Release the lock at ${name} now? This is recorded in the gate log under your name.`)) return;
    try { const out = await MX.api('POST', `/api/doors/${id}/unlock`, {}); out.connected ? ok('Release sent to the door') : err('The lock is not connected, so the door will not open. The request expires in 30 seconds.'); } catch (e) { err(e.message); }
  }
  async function removeDoor(id, name) {
    if (!confirm(`Remove ${name}? Its key stops working and its tablet shows the set-up screen.`)) return;
    try { await MX.api('DELETE', `/api/doors/${id}`); renderDoors(); } catch (e) { err(e.message); }
  }
  async function decideFace(id, decision) {
    let reason = '';
    if (decision === 'reject') { reason = prompt('Reason (shown to the resident), for example "photo too dark":'); if (reason === null) return; }
    if (decision === 'remove' && !confirm('Remove this person from face entry? The door unit deletes its copy the next time it collects the list.')) return;
    try { await MX.api('POST', `/api/faces/${id}/decide`, { decision, reason }); ok(decision === 'approve' ? 'Approved; the door unit will collect it' : 'Done'); renderDoors(); if (global.renderNav) global.renderNav(); }
    catch (e) { err(e.message); }
  }
  Object.assign(global, { renderDoors, openDoorModal, submitDoor, releaseDoor, removeDoor, decideFace, editDoor, saveDoor });
})(window);
