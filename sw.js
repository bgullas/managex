/* ManAgeX resident app service worker.
   Nothing personal is ever stored on the phone: pages and data always come from the
   server. The only job here is to show a plain message instead of the browser's error
   page when the phone has no connection. */
const OFFLINE = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ManAgeX</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0D0F12;color:#E8ECF4;font-family:system-ui,sans-serif;text-align:center;padding:24px}button{margin-top:18px;padding:11px 22px;border:none;border-radius:8px;background:#00C9A7;color:#06241d;font-weight:600;font-size:15px}</style></head>
<body><div><h1 style="font-size:20px">No connection</h1><p style="color:#8B93A5">ManAgeX needs the internet to show your unit's latest information.</p><button onclick="location.reload()">Try again</button></div></body></html>`;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
