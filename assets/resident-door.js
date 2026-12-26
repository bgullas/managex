/* Resident app: face access and calls from the door station. Server only. */
(function (global) {
  const $ = (id) => document.getElementById(id);
  const say = (m, kind) => MXUtil.toast(m, kind || 'info');

  /* ───────────── Face access ───────────── */
  let chosenPhoto = null;
  async function renderFaceView() {
    const box = $('face-root');
    if (!MX.remote) { box.innerHTML = `<div class="card">${emptyStateHtml('ti-face-id', 'Not available in this demo', 'Face access works on the hosted version.')}</div>`; return; }
    let data; try { data = await MX.api('GET', '/api/face'); } catch (e) { box.innerHTML = `<div class="card">${emptyStateHtml('ti-face-id', e.message, '')}</div>`; return; }
    const f = data.face, cls = { 'Pending review': 'b-amber', 'Approved': 'b-green', 'Rejected': 'b-red' };
    const status = f ? `<div class="card" style="display:flex;gap:14px;align-items:center;margin-bottom:12px">
        ${f.photo ? `<img src="${f.photo}" alt="Your photo" style="width:72px;height:72px;border-radius:50%;object-fit:cover">` : `<div style="width:72px;height:72px;border-radius:50%;background:var(--mx-panel);display:flex;align-items:center;justify-content:center;color:var(--mx-muted)"><i class="ti ti-photo-off"></i></div>`}
        <div style="flex:1"><span class="badge ${cls[f.status]}">${f.status}</span>
          <div style="font-size:12.5px;color:var(--mx-secondary);margin-top:6px;line-height:1.45">${f.status === 'Approved' ? 'Your face opens the door. Look at the camera as you walk up.' : f.status === 'Pending review' ? 'The management office is checking your photo.' : 'Not accepted' + (f.reason ? ': ' + f.reason : '') + '. You can send another photo.'}</div></div></div>
        <button class="btn-secondary" onclick="withdrawFace()" style="margin-bottom:16px"><i class="ti ti-trash" aria-hidden="true"></i> ${f.status === 'Approved' ? 'Stop using my face and delete my photo' : 'Delete my photo'}</button>` : '';
    box.innerHTML = `${data.hasDoorStation ? '' : `<div class="card" style="margin-bottom:12px"><div style="font-size:12.5px;color:var(--mx-amber)">No door station has been set up at this property yet. You can still send your photo; it will be used once one is fitted.</div></div>`}
      ${status}
      <div class="section-label">${f ? 'Send a new photo' : 'Set up face access'}</div>
      <div class="card">
        <div style="font-size:12.5px;color:var(--mx-secondary);line-height:1.5;margin-bottom:12px">Take a clear photo of your own face, looking straight at the camera, in good light, without sunglasses or a mask.</div>
        <input type="file" id="face-file" accept="image/*" capture="user" style="display:none" onchange="pickFacePhoto(event)">
        <div id="face-preview" style="text-align:center;margin-bottom:12px"></div>
        <button class="btn-secondary" onclick="document.getElementById('face-file').click()"><i class="ti ti-camera" aria-hidden="true"></i> Take or choose a photo</button>
        <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;color:var(--mx-secondary);line-height:1.45;margin:14px 0"><input type="checkbox" id="face-consent" style="margin-top:2px">
          <span>I agree that this photo of my face is kept by the management office and on the door unit, and used only to let me in. I can withdraw at any time here, and the photo is then deleted.</span></label>
        <button class="pay-btn" onclick="submitFace()"><i class="ti ti-send" aria-hidden="true"></i> Send for approval</button>
      </div>`;
    chosenPhoto = null;
  }
  // Shrink to a small square-ish JPEG on the phone, so only a modest picture ever leaves it.
  function pickFacePhoto(evt) {
    const file = evt.target.files[0]; if (!file) return;
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 640 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let quality = 0.85; chosenPhoto = c.toDataURL('image/jpeg', quality);
      while (chosenPhoto.length > 280 * 1024 && quality > 0.4) { quality -= 0.1; chosenPhoto = c.toDataURL('image/jpeg', quality); }
      $('face-preview').innerHTML = `<img src="${chosenPhoto}" alt="Chosen photo" style="width:140px;height:140px;border-radius:50%;object-fit:cover;border:2px solid var(--mx-teal)">`;
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => say('That file could not be read as a picture', 'error');
    img.src = URL.createObjectURL(file);
  }
  async function submitFace() {
    if (!chosenPhoto) return say('Take or choose a photo first', 'error');
    if (!$('face-consent').checked) return say('Tick the box to agree before sending', 'error');
    try { await MX.api('POST', '/api/face', { photo: chosenPhoto, consent: true }); say('Photo sent to the management office', 'success'); renderFaceView(); }
    catch (e) { say(e.message, 'error'); }
  }
  async function withdrawFace() {
    if (!confirm('Delete your photo? Your face will stop opening the door.')) return;
    try { await MX.api('DELETE', '/api/face'); say('Photo deleted', 'success'); renderFaceView(); } catch (e) { say(e.message, 'error'); }
  }

  /* ───────────── Calls from the door ───────────── */
  let call = null, pc = null, mic = null, pendingIce = [], ringTimer = null, audioCtx = null;
  const post = (path, body) => MX.api('POST', `/api/calls/${call.id}/${path}`, body || {});
  function ring(on) {
    clearInterval(ringTimer); ringTimer = null;
    if (!on) return;
    const beep = () => { try {
      audioCtx = audioCtx || new (global.AudioContext || global.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.35);
    } catch (e) { /* the phone may not allow sound before a tap */ } if (navigator.vibrate) navigator.vibrate(300); };
    beep(); ringTimer = setInterval(beep, 1500);
  }
  function showCall(state) {
    const o = $('call-overlay'); o.style.display = state ? 'flex' : 'none';
    if (!state) return;
    $('call-from').textContent = call.from;
    $('call-state').textContent = state === 'ringing' ? 'Someone is at the door' : 'Connected';
    $('call-ringing').style.display = state === 'ringing' ? 'flex' : 'none';
    $('call-live').style.display = state === 'live' ? 'flex' : 'none';
    $('call-video').style.display = state === 'live' ? 'block' : 'none';
  }
  function cleanup() {
    ring(false);
    if (pc) { pc.close(); pc = null; }
    if (mic) { mic.getTracks().forEach(t => t.stop()); mic = null; }
    call = null; pendingIce = []; showCall(null);
  }
  async function answerCall() {
    ring(false);
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { mic = null; say('No microphone: you can see and hear the visitor, but they cannot hear you', 'info'); }
    pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    if (mic) mic.getTracks().forEach(t => pc.addTrack(t, mic));
    pc.ontrack = (e) => {
      const v = $('call-video'); if (v.srcObject !== e.streams[0]) v.srcObject = e.streams[0];
      // A phone may refuse to start a video with sound by itself: start it silent and offer a tap for sound.
      v.muted = false; v.play().catch(() => { v.muted = true; v.play().catch(() => {}); v.onclick = () => { v.muted = false; v.onclick = null; if (call) $('call-state').textContent = 'Connected'; }; if (call) $('call-state').textContent = 'Connected · tap the picture for sound'; });
    };
    pc.onicecandidate = (e) => { if (e.candidate && call) post('signal', { data: { candidate: e.candidate } }).catch(() => {}); };
    // Say plainly when picture and sound cannot get through, instead of leaving a black box.
    const mine = pc; let slow = setTimeout(() => { if (pc === mine && call && !/connected|completed/.test(mine.iceConnectionState)) $('call-state').textContent = 'Still connecting picture and sound…'; }, 6000);
    pc.oniceconnectionstatechange = () => {
      if (pc !== mine || !call) return;
      const st = mine.iceConnectionState;
      if (st === 'connected' || st === 'completed') { clearTimeout(slow); if (!/tap the picture/.test($('call-state').textContent)) $('call-state').textContent = 'Connected'; }
      else if (st === 'failed') $('call-state').textContent = 'Picture and sound cannot get through on this network. You can still open the door.';
      else if (st === 'disconnected') $('call-state').textContent = 'Connection interrupted…';
    };
    try { await post('answer'); showCall('live'); $('call-state').textContent = 'Connecting picture and sound…'; } catch (e) { say(e.message, 'error'); cleanup(); }
  }
  async function onSignal(data) {
    if (!pc) return;
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
      await post('signal', { data: { sdp: pc.localDescription } });
    } else if (data.candidate) { if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {}); else pendingIce.push(data.candidate); }
  }
  async function openDoorFromCall() {
    try { await post('unlock'); say('Door released', 'success'); $('call-open-btn').disabled = true; setTimeout(() => { const b = $('call-open-btn'); if (b) b.disabled = false; }, 6000); }
    catch (e) { say(e.message, 'error'); }
  }
  function endCallFromPhone() { if (call) post('end').catch(() => {}); cleanup(); }
  function toggleMute() { if (!mic) return; const t = mic.getAudioTracks()[0]; t.enabled = !t.enabled; $('call-mute-btn').textContent = t.enabled ? 'Mute' : 'Unmute'; }

  function listenForCalls() {
    if (!MX.remote || !global.EventSource) return;
    const es = new EventSource('/api/calls/stream');
    es.addEventListener('call.incoming', (e) => { const c = JSON.parse(e.data); if (call) return; call = c; showCall('ringing'); ring(true); });
    es.addEventListener('call.taken', (e) => { const c = JSON.parse(e.data); if (call && call.id === c.id && c.by !== MX.user.id) { say('Answered on another phone in your household'); cleanup(); } });
    es.addEventListener('call.signal', (e) => { const c = JSON.parse(e.data); if (call && call.id === c.id) onSignal(c.data).catch(err => console.error(err)); });
    es.addEventListener('call.ended', (e) => { const c = JSON.parse(e.data); if (call && call.id === c.id) { if (c.status === 'missed') say('Missed call from the door'); cleanup(); } });
  }

  Object.assign(global, { renderFaceView, pickFacePhoto, submitFace, withdrawFace, answerCall, openDoorFromCall, endCallFromPhone, toggleMute, listenForCalls });
})(window);
