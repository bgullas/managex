/* Door stations: face enrolment, the door unit's own API, and visitor calls.

   The door unit (a face-recognition terminal with a relay for the magnetic lock, plus a
   tablet) does the matching and switches the lock itself. This server is the register of
   who may enter and the switchboard for calls:

     resident sends a photo with consent → office approves → the door unit collects the
     approved list (GET /api/door/v1/faces) → it reports each entry (POST .../events).

     visitor dials a unit on the tablet (POST .../calls) → that unit's phones ring →
     the two sides exchange WebRTC offers through this server → video and audio then flow
     directly between tablet and phone → "Open door" queues a command the door unit
     collects (GET .../commands).

   A door unit signs in with its own key, never a person's session. Face photos live in
   their own table, not in the property's working document, so they are sent only to the
   office screen that approves them, the resident they belong to, and the door unit.
   Calls in progress are held in memory: this assumes one running copy of the server.

   A door can be one unit that does everything (kind "station"), or a tablet that takes the
   calls plus a separate lock controller inside the building (kind "lock") that switches the
   magnetic lock. A station that names a lock controller never receives "unlock" itself: the
   order goes to the controller, and the station is only told to show that the door is open.
   A lock controller's key can collect and confirm orders and report the door sensor, and
   nothing else: no unit list, no faces, no calls. */
module.exports = function createDoor(ctx) {
  const { q, pool, send, readJSON, bad, sha, crypto, todayISO, audit } = ctx;

  const SCHEMA = `
  CREATE TABLE IF NOT EXISTS door_devices (
    id text PRIMARY KEY, property_id text NOT NULL REFERENCES properties(id), name text NOT NULL, block text NOT NULL DEFAULT '',
    key_hash text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), last_seen timestamptz);
  CREATE TABLE IF NOT EXISTS face_enrolments (
    id text PRIMARY KEY, property_id text NOT NULL REFERENCES properties(id), user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    unit text NOT NULL, name text NOT NULL, photo text, status text NOT NULL, reason text NOT NULL DEFAULT '',
    consent_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, changed_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS door_commands (
    id bigserial PRIMARY KEY, device_id text NOT NULL REFERENCES door_devices(id) ON DELETE CASCADE, action text NOT NULL,
    requested_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), taken_at timestamptz);
  ALTER TABLE door_devices ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'station';
  ALTER TABLE door_devices ADD COLUMN IF NOT EXISTS lock_id text REFERENCES door_devices(id) ON DELETE SET NULL;
  ALTER TABLE door_devices ADD COLUMN IF NOT EXISTS open_on_answer boolean NOT NULL DEFAULT false;
  ALTER TABLE door_commands ADD COLUMN IF NOT EXISTS done_at timestamptz;
  ALTER TABLE door_commands ADD COLUMN IF NOT EXISTS result text;
  `;
  const ONLINE_MS = 90000;
  const isOnline = (t) => !!t && Date.now() - new Date(t).getTime() < ONLINE_MS;

  const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
  const MAX_PHOTO = 400 * 1024;
  const RING_SECONDS = 45;
  const streams = new Map();   // channel → set of open event streams
  const calls = new Map();     // call id → call
  const waiters = new Map();   // device id → functions waiting for a command

  /* ── event streams ── */
  function openStream(req, res, channel) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(':ok\n\n');
    if (!streams.has(channel)) streams.set(channel, new Set());
    streams.get(channel).add(res);
    const ping = setInterval(() => { try { res.write(':ping\n\n'); } catch (e) { /* closed */ } }, 20000);
    req.on('close', () => { clearInterval(ping); const set = streams.get(channel); if (set) { set.delete(res); if (!set.size) streams.delete(channel); } });
  }
  function push(channel, event, data) {
    for (const res of streams.get(channel) || []) { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) { /* closed */ } }
  }
  const unitChannel = (propertyId, unit) => `unit:${propertyId}:${unit}`;
  const doorChannel = (callId) => `door:${callId}`;

  /* ── the property's gate log ── */
  async function logAccess(propertyId, line) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query(`SELECT state FROM properties WHERE id = $1 FOR UPDATE`, [propertyId]);
      if (r.rowCount) {
        const s = r.rows[0].state;
        const now = new Date(Date.now() + 8 * 3600000);
        const h = now.getUTCHours(), time = `${((h + 11) % 12) + 1}:${String(now.getUTCMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
        s.accessLog = s.accessLog || [];
        s.accessLog.unshift({ date: todayISO(), time, ...line });
        await c.query(`UPDATE properties SET state = $2, version = version + 1 WHERE id = $1`, [propertyId, JSON.stringify(s)]);
      }
      await c.query('COMMIT');
    } catch (e) { try { await c.query('ROLLBACK'); } catch (_) {} throw e; } finally { c.release(); }
  }

  function wake(deviceId) {
    for (const w of waiters.get(deviceId) || []) w();
    waiters.delete(deviceId);
  }
  // The order goes to whatever switches the lock: the station itself, or its lock controller.
  // Returns whether that device is connected now, so the person asking can be told.
  async function queueUnlock(deviceId, requestedBy) {
    const d = (await q(`SELECT d.id, d.last_seen, l.id AS lock, l.last_seen AS lock_seen FROM door_devices d LEFT JOIN door_devices l ON l.id = d.lock_id WHERE d.id = $1`, [deviceId])).rows[0];
    if (!d) return { connected: false };
    const target = d.lock || d.id;
    await q(`INSERT INTO door_commands (device_id, action, requested_by) VALUES ($1,'unlock',$2)`, [target, requestedBy]);
    wake(target);
    if (d.lock) { await q(`INSERT INTO door_commands (device_id, action, requested_by) VALUES ($1,'notice',$2)`, [d.id, requestedBy]); wake(d.id); }
    return { connected: isOnline(d.lock ? d.lock_seen : d.last_seen) };
  }
  async function takeCommands(deviceId) {
    const r = await q(`UPDATE door_commands SET taken_at = now() WHERE device_id = $1 AND taken_at IS NULL AND created_at > now() - interval '30 seconds' RETURNING id, action, requested_by`, [deviceId]);
    return r.rows.map(c => ({ id: Number(c.id), action: c.action, seconds: 5, requestedBy: c.requested_by }));
  }

  function endCall(call, status, tell) {
    if (!calls.has(call.id)) return;
    calls.delete(call.id); clearTimeout(call.timer);
    push(doorChannel(call.id), 'call.ended', { id: call.id, status });
    push(unitChannel(call.propertyId, call.unit), 'call.ended', { id: call.id, status });
    if (tell !== false) logAccess(call.propertyId, { identity: `Visitor call from ${call.deviceName} — ${status}`, gate: call.deviceName, method: 'Intercom', unit: call.unit, outcome: call.unlocked ? 'Granted' : status === 'answered' ? 'Answered' : 'No answer' }).catch(e => console.error('door log', e.message));
  }

  /* ───────────────────────── the door unit's side ───────────────────────── */
  async function device(req, res, pathname, url) {
    if (!pathname.startsWith('/api/door/v1/')) return false;
    const m = req.method;
    let mm;

    // The tablet's event stream for one call is opened with that call's own short-lived token,
    // because a browser's EventSource cannot send the device key as a header.
    if ((mm = /^\/api\/door\/v1\/calls\/([0-9a-f-]{36})\/stream$/.exec(pathname)) && m === 'GET') {
      const call = calls.get(mm[1]);
      if (!call || url.searchParams.get('t') !== call.token) return send(res, 404, { error: 'not_found' }), true;
      openStream(req, res, doorChannel(call.id));
      return true;
    }

    const key = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    const d = key ? (await q(`SELECT d.*, p.name AS property_name FROM door_devices d JOIN properties p ON p.id = d.property_id WHERE d.key_hash = $1`, [sha(key[1].trim())])).rows[0] : null;
    if (!d) return send(res, 401, { error: 'bad_device_key', message: 'This door station is not registered.' }), true;
    q(`UPDATE door_devices SET last_seen = now() WHERE id = $1`, [d.id]).catch(() => {});

    const lockOnly = d.kind === 'lock';
    if (pathname === '/api/door/v1/hello' && m === 'GET') {
      if (lockOnly) return send(res, 200, { device: { id: d.id, name: d.name, block: d.block, kind: 'lock' }, property: d.property_name, pulseSeconds: 5 }), true;
      const st = (await q(`SELECT state FROM properties WHERE id = $1`, [d.property_id])).rows[0].state;
      const units = (st.units || []).filter(u => !d.block || !u.block || u.block === d.block).map(u => ({ unit: u.unit, block: u.block || '' }));
      return send(res, 200, { device: { id: d.id, name: d.name, block: d.block, kind: 'station', separateLock: !!d.lock_id }, property: d.property_name, units }), true;
    }

    // Everyone approved for this property, and everyone since removed, so the unit can add and delete.
    if (lockOnly && (pathname === '/api/door/v1/faces' || pathname.startsWith('/api/door/v1/calls'))) return send(res, 403, { error: 'lock_controller', message: 'A lock controller cannot use this.' }), true;
    if (pathname === '/api/door/v1/faces' && m === 'GET') {
      const r = await q(`SELECT id, unit, name, photo, status, changed_at FROM face_enrolments WHERE property_id = $1 AND status IN ('Approved','Removed') ORDER BY changed_at`, [d.property_id]);
      return send(res, 200, { faces: r.rows.map(f => ({ id: f.id, unit: f.unit, name: f.name, status: f.status === 'Approved' ? 'active' : 'removed', photo: f.status === 'Approved' ? f.photo : null, changedAt: f.changed_at })) }), true;
    }

    // What happened at the door. The unit has already decided whether to open; this is the record.
    if (pathname === '/api/door/v1/events' && m === 'POST') {
      const body = await readJSON(req);
      if (lockOnly && body.type !== 'door_forced' && body.type !== 'door_held_open') throw bad(403, 'lock_controller', 'A lock controller reports the door sensor only.');
      if (body.type === 'face_match') {
        const f = (await q(`SELECT unit, name FROM face_enrolments WHERE id = $1 AND property_id = $2 AND status = 'Approved'`, [String(body.faceId || ''), d.property_id])).rows[0];
        if (!f) { await logAccess(d.property_id, { identity: 'Face not on the approved list', gate: d.name, method: 'Face', unit: '—', outcome: 'Denied' }); return send(res, 200, { ok: true, known: false }), true; }
        await logAccess(d.property_id, { identity: `${f.name} — face recognised`, gate: d.name, method: 'Face', unit: f.unit, outcome: 'Granted' });
        return send(res, 200, { ok: true, known: true }), true;
      }
      if (body.type === 'unknown_face') { await logAccess(d.property_id, { identity: 'Unrecognised face', gate: d.name, method: 'Face', unit: '—', outcome: 'Denied' }); return send(res, 200, { ok: true }), true; }
      if (body.type === 'door_forced' || body.type === 'door_held_open') { await logAccess(d.property_id, { identity: body.type === 'door_forced' ? 'Door forced open' : 'Door held open too long', gate: d.name, method: 'Sensor', unit: '—', outcome: 'Denied' }); return send(res, 200, { ok: true }), true; }
      throw bad(400, 'bad_event', 'Unknown event type.');
    }

    // Wait up to 25 seconds for an "open the door" request, so the lock reacts at once.
    if (pathname === '/api/door/v1/commands' && m === 'GET') {
      let cmds = await takeCommands(d.id);
      if (!cmds.length && url.searchParams.get('wait') !== '0') {
        await new Promise(resolve => {
          const t = setTimeout(resolve, 25000);
          const list = waiters.get(d.id) || []; list.push(() => { clearTimeout(t); resolve(); }); waiters.set(d.id, list);
          req.on('close', () => { clearTimeout(t); resolve(); });
        });
        cmds = await takeCommands(d.id);
      }
      return send(res, 200, { commands: cmds }), true;
    }

    // The device says what became of an order: the relay fired, or it could not.
    if ((mm = /^\/api\/door\/v1\/commands\/(\d+)\/done$/.exec(pathname)) && m === 'POST') {
      const result = (await readJSON(req)).result === 'failed' ? 'failed' : 'opened';
      const r = await q(`UPDATE door_commands SET done_at = now(), result = $3 WHERE id = $1 AND device_id = $2 AND taken_at IS NOT NULL AND done_at IS NULL RETURNING id`, [mm[1], d.id, result]);
      if (!r.rowCount) return send(res, 404, { error: 'not_found' }), true;
      if (result === 'failed') await logAccess(d.property_id, { identity: 'Lock did not release when asked', gate: d.name, method: 'Sensor', unit: '—', outcome: 'Denied' });
      return send(res, 200, { ok: true }), true;
    }

    if (pathname === '/api/door/v1/calls' && m === 'POST') {
      const body = await readJSON(req);
      const st = (await q(`SELECT state FROM properties WHERE id = $1`, [d.property_id])).rows[0].state;
      const unit = (st.units || []).find(u => u.unit === body.unit);
      if (!unit) throw bad(404, 'no_such_unit', 'That unit is not on record.');
      const call = { id: crypto.randomUUID(), token: crypto.randomBytes(16).toString('hex'), propertyId: d.property_id, deviceId: d.id, deviceName: d.name, unit: unit.unit, status: 'ringing', unlocked: false, createdAt: Date.now() };
      call.timer = setTimeout(() => endCall(call, 'missed'), RING_SECONDS * 1000);
      calls.set(call.id, call);
      const listening = (streams.get(unitChannel(d.property_id, unit.unit)) || new Set()).size;
      push(unitChannel(d.property_id, unit.unit), 'call.incoming', { id: call.id, from: d.name });
      return send(res, 201, { id: call.id, token: call.token, ringSeconds: RING_SECONDS, phonesListening: listening }), true;
    }
    if ((mm = /^\/api\/door\/v1\/calls\/([0-9a-f-]{36})\/(signal|end)$/.exec(pathname)) && m === 'POST') {
      const call = calls.get(mm[1]);
      if (!call || call.deviceId !== d.id) return send(res, 404, { error: 'not_found' }), true;
      if (mm[2] === 'end') { endCall(call, call.status === 'answered' ? 'answered' : 'cancelled'); return send(res, 200, { ok: true }), true; }
      push(unitChannel(call.propertyId, call.unit), 'call.signal', { id: call.id, data: (await readJSON(req)).data });
      return send(res, 200, { ok: true }), true;
    }
    return send(res, 404, { error: 'not_found' }), true;
  }

  /* ───────────────────────── signed-in people ───────────────────────── */
  async function user(req, res, pathname, url, u, propertyId) {
    const m = req.method;
    const manager = u.role === 'property_manager' || u.role === 'ma_admin';
    let mm;

    /* resident: calls */
    if (pathname === '/api/calls/stream' && m === 'GET') {
      if (u.role !== 'resident') throw bad(403, 'forbidden', 'Calls ring on resident sign-ins only.');
      openStream(req, res, unitChannel(u.property_id, u.unit));
      for (const call of calls.values()) if (call.propertyId === u.property_id && call.unit === u.unit && call.status === 'ringing') push(unitChannel(u.property_id, u.unit), 'call.incoming', { id: call.id, from: call.deviceName });
      return true;
    }
    if ((mm = /^\/api\/calls\/([0-9a-f-]{36})\/(answer|signal|unlock|end)$/.exec(pathname)) && m === 'POST') {
      const call = calls.get(mm[1]);
      if (!call || u.role !== 'resident' || call.propertyId !== u.property_id || call.unit !== u.unit) throw bad(404, 'not_found', 'That call has ended.');
      const action = mm[2];
      if (action === 'answer') {
        if (call.status !== 'ringing') throw bad(409, 'taken', 'Someone else in your household has answered.');
        call.status = 'answered'; call.answeredBy = u.id; clearTimeout(call.timer);
        call.timer = setTimeout(() => endCall(call, 'answered'), 5 * 60000); // a call cannot hold the line for ever
        push(unitChannel(call.propertyId, call.unit), 'call.taken', { id: call.id, by: u.id });
        push(doorChannel(call.id), 'call.answered', { id: call.id });
        /* a station set to "open on answer" releases its lock as soon as the resident picks up */
        const dev = (await q(`SELECT open_on_answer FROM door_devices WHERE id = $1`, [call.deviceId])).rows[0];
        if (dev && dev.open_on_answer) {
          call.unlocked = true;
          const sent = await queueUnlock(call.deviceId, `${u.username} (${u.unit})`);
          push(doorChannel(call.id), 'call.unlock', { id: call.id });
          await logAccess(call.propertyId, { identity: `Door released when ${u.unit} answered a call`, gate: call.deviceName, method: 'Intercom', unit: u.unit, outcome: 'Granted' });
          return send(res, 200, { ok: true, opened: true, connected: sent.connected }), true;
        }
        return send(res, 200, { ok: true }), true;
      }
      if (call.answeredBy !== u.id && action !== 'end') throw bad(403, 'forbidden', 'Answer the call first.');
      if (action === 'signal') { push(doorChannel(call.id), 'call.signal', { id: call.id, data: (await readJSON(req)).data }); return send(res, 200, { ok: true }), true; }
      if (action === 'unlock') {
        call.unlocked = true;
        const sent = await queueUnlock(call.deviceId, `${u.username} (${u.unit})`);
        push(doorChannel(call.id), 'call.unlock', { id: call.id });
        await logAccess(call.propertyId, { identity: `Door released by ${u.unit} during a call`, gate: call.deviceName, method: 'Intercom', unit: u.unit, outcome: 'Granted' });
        return send(res, 200, { ok: true, connected: sent.connected }), true;
      }
      endCall(call, call.status === 'answered' ? 'answered' : 'declined');
      return send(res, 200, { ok: true }), true;
    }

    /* resident: own face photo */
    if (pathname === '/api/face') {
      if (u.role !== 'resident') throw bad(403, 'forbidden', 'Face access is set up from a resident sign-in.');
      if (m === 'GET') {
        const f = (await q(`SELECT id, status, reason, photo, consent_at FROM face_enrolments WHERE user_id = $1 AND status <> 'Removed' ORDER BY consent_at DESC LIMIT 1`, [u.id])).rows[0];
        const doors = (await q(`SELECT 1 FROM door_devices WHERE property_id = $1 LIMIT 1`, [u.property_id])).rowCount;
        return send(res, 200, { hasDoorStation: doors > 0, face: f ? { id: f.id, status: f.status, reason: f.reason, photo: f.photo, consentAt: f.consent_at } : null }), true;
      }
      if (m === 'POST') {
        const body = await readJSON(req);
        if (body.consent !== true) throw bad(400, 'consent_required', 'Tick the consent box first.');
        if (typeof body.photo !== 'string' || !PHOTO.test(body.photo) || body.photo.length > MAX_PHOTO) throw bad(400, 'bad_photo', 'Send one JPEG photo under 300 KB.');
        await q(`UPDATE face_enrolments SET status = 'Removed', photo = NULL, changed_at = now() WHERE user_id = $1 AND status <> 'Removed'`, [u.id]);
        const id = 'fc-' + crypto.randomBytes(6).toString('hex');
        await q(`INSERT INTO face_enrolments (id, property_id, user_id, unit, name, photo, status) VALUES ($1,$2,$3,$4,$5,$6,'Pending review')`, [id, u.property_id, u.id, u.unit, u.display_name || u.username, body.photo]);
        await audit(u, 'Sent a face photo for door access', u.unit);
        return send(res, 201, { ok: true, id }), true;
      }
      if (m === 'DELETE') {
        // Withdrawing consent deletes the photo here; the door unit deletes its copy on its next collection.
        await q(`UPDATE face_enrolments SET status = 'Removed', photo = NULL, changed_at = now() WHERE user_id = $1 AND status <> 'Removed'`, [u.id]);
        await audit(u, 'Withdrew face access', u.unit);
        return send(res, 200, { ok: true }), true;
      }
    }

    /* office: door stations and the approval queue */
    if (pathname === '/api/doors' && m === 'GET') {
      if (!manager && u.role !== 'security') throw bad(403, 'forbidden', 'Not available for this sign-in.');
      const devices = (await q(`SELECT d.id, d.name, d.block, d.kind, d.lock_id, d.open_on_answer, d.created_at, d.last_seen,
          (SELECT max(done_at) FROM door_commands c WHERE c.device_id = d.id AND c.result = 'opened') AS last_opened
          FROM door_devices d WHERE d.property_id = $1 ORDER BY d.created_at`, [propertyId])).rows
        .map(d => ({ id: d.id, name: d.name, block: d.block, kind: d.kind, lockId: d.lock_id, openOnAnswer: d.open_on_answer, lastSeen: d.last_seen, online: isOnline(d.last_seen), lastOpened: d.last_opened }));
      const faces = manager ? (await q(`SELECT id, unit, name, photo, status, reason, consent_at FROM face_enrolments WHERE property_id = $1 AND status <> 'Removed' ORDER BY consent_at DESC`, [propertyId])).rows
        .map(f => ({ id: f.id, unit: f.unit, name: f.name, photo: f.photo, status: f.status, reason: f.reason, consentAt: f.consent_at })) : [];
      return send(res, 200, { devices, faces }), true;
    }
    if (!manager) return false;
    if (pathname === '/api/doors' && m === 'POST') {
      if (!propertyId) throw bad(400, 'no_property', 'Open a property first.');
      const body = await readJSON(req);
      const name = String(body.name || '').replace(/[<>"'`]/g, '').trim().slice(0, 60);
      if (!name) throw bad(400, 'name_required', 'Give the door station a name.');
      const kind = body.kind === 'lock' ? 'lock' : 'station';
      let lockId = null;
      if (kind === 'station' && body.lockId) {
        const l = (await q(`SELECT id FROM door_devices WHERE id = $1 AND property_id = $2 AND kind = 'lock'`, [String(body.lockId), propertyId])).rows[0];
        if (!l) throw bad(400, 'no_such_lock', 'Choose a lock controller of this property.');
        lockId = l.id;
      }
      const id = 'door-' + crypto.randomBytes(5).toString('hex'), key = 'mxd_' + crypto.randomBytes(24).toString('hex');
      await q(`INSERT INTO door_devices (id, property_id, name, block, key_hash, kind, lock_id, open_on_answer) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, propertyId, name, String(body.block || '').replace(/[<>"'`]/g, '').slice(0, 40), sha(key), kind, lockId, kind === 'station' && body.openOnAnswer === true]);
      await audit(u, kind === 'lock' ? 'Added a lock controller' : 'Added a door station', name, { propertyId });
      return send(res, 201, { ok: true, id, key }), true;
    }
    if ((mm = /^\/api\/doors\/(door-[0-9a-f]+)(\/unlock)?$/.exec(pathname))) {
      const d = (await q(`SELECT * FROM door_devices WHERE id = $1 AND property_id = $2`, [mm[1], propertyId])).rows[0];
      if (!d) throw bad(404, 'not_found', 'Door station not found.');
      if (mm[2] && m === 'POST') {
        const sent = await queueUnlock(d.id, u.username);
        await logAccess(propertyId, { identity: `Door released from the office by ${u.display_name || u.username}`, gate: d.name, method: 'Remote', unit: '—', outcome: 'Granted' });
        await audit(u, 'Released a door from the office', d.name, { propertyId });
        return send(res, 200, { ok: true, connected: sent.connected }), true;
      }
      if (!mm[2] && m === 'PATCH') {
        /* change which lock a station switches, and whether it opens when the resident answers */
        if (d.kind !== 'station') throw bad(400, 'not_a_station', 'Only a station has these settings.');
        const body = await readJSON(req);
        let lockId = d.lock_id, onAnswer = d.open_on_answer;
        if ('lockId' in body) {
          lockId = null;
          if (body.lockId) {
            const l = (await q(`SELECT id FROM door_devices WHERE id = $1 AND property_id = $2 AND kind = 'lock'`, [String(body.lockId), propertyId])).rows[0];
            if (!l) throw bad(400, 'no_such_lock', 'Choose a lock controller of this property.');
            lockId = l.id;
          }
        }
        if ('openOnAnswer' in body) onAnswer = body.openOnAnswer === true;
        await q(`UPDATE door_devices SET lock_id = $2, open_on_answer = $3 WHERE id = $1`, [d.id, lockId, onAnswer]);
        await audit(u, 'Changed a door station', `${d.name}: ${lockId ? 'separate lock controller' : 'own lock'}, ${onAnswer ? 'opens on answer' : 'opens on Unlock'}`, { propertyId });
        return send(res, 200, { ok: true }), true;
      }
      if (!mm[2] && m === 'DELETE') {
        await q(`DELETE FROM door_devices WHERE id = $1`, [d.id]);
        await audit(u, 'Removed a door station', d.name, { propertyId });
        return send(res, 200, { ok: true }), true;
      }
    }
    if ((mm = /^\/api\/faces\/(fc-[0-9a-f]+)\/decide$/.exec(pathname)) && m === 'POST') {
      const body = await readJSON(req);
      const status = { approve: 'Approved', reject: 'Rejected', remove: 'Removed' }[body.decision];
      if (!status) throw bad(400, 'bad_decision', 'Choose approve, reject or remove.');
      const reason = String(body.reason || '').replace(/[<>"'`]/g, '').slice(0, 200);
      const r = await q(`UPDATE face_enrolments SET status = $3, reason = $4, decided_at = now(), changed_at = now(), photo = CASE WHEN $3 = 'Approved' THEN photo ELSE NULL END WHERE id = $1 AND property_id = $2 AND status <> 'Removed' RETURNING unit, name`, [mm[1], propertyId, status, reason]);
      if (!r.rowCount) throw bad(404, 'not_found', 'That request is no longer there.');
      await audit(u, `Face access ${status.toLowerCase()}`, `${r.rows[0].name} (${r.rows[0].unit})`, { propertyId });
      return send(res, 200, { ok: true }), true;
    }
    return false;
  }

  /* When a sign-in is switched off, its face stops opening the door. */
  async function onUserDeactivated(userId) {
    await q(`UPDATE face_enrolments SET status = 'Removed', photo = NULL, changed_at = now() WHERE user_id = $1 AND status <> 'Removed'`, [userId]);
  }

  return { SCHEMA, device, user, onUserDeactivated };
};
