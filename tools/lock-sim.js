#!/usr/bin/env node
/* Stand-in for the lock controller, for testing without the board.
   Usage: node tools/lock-sim.js https://your-managex-server mxd_key
   It does what the board does: asks the server for orders, "pulses the relay", confirms. */
const [server, key] = process.argv.slice(2);
if (!server || !key) { console.error('Usage: node tools/lock-sim.js <server address> <lock controller key>'); process.exit(1); }
const call = async (method, path, body) => {
  const res = await fetch(server.replace(/\/$/, '') + '/api/door/v1' + path, { method, headers: { Authorization: 'Bearer ' + key, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`);
  return res.json();
};
(async () => {
  const hello = await call('GET', '/hello');
  console.log(`Connected as "${hello.device.name}" at ${hello.property}. Waiting for orders…`);
  for (;;) {
    try {
      const { commands } = await call('GET', '/commands');
      for (const c of commands) {
        if (c.action !== 'unlock') continue;
        console.log(`${new Date().toLocaleTimeString()}  RELAY ON for ${c.seconds}s (asked by ${c.requestedBy})`);
        await new Promise(r => setTimeout(r, c.seconds * 1000));
        console.log(`${new Date().toLocaleTimeString()}  RELAY OFF`);
        await call('POST', `/commands/${c.id}/done`, { result: 'opened' });
      }
    } catch (e) { console.error(e.message); await new Promise(r => setTimeout(r, 5000)); }
  }
})();
