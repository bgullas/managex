/* Local run: a throwaway PostgreSQL in .devdb plus the server on http://localhost:8790.
   First sign-in: bluegraph / local-admin-password (local only). Run with: node server/dev.js */
const path = require('path');
const fs = require('fs');
const EmbeddedPostgres = require('embedded-postgres').default || require('embedded-postgres');
(async () => {
  const dir = path.join(__dirname, '..', '.devdb');
  const fresh = !fs.existsSync(dir);
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: 54330, persistent: true, onLog: () => {}, onError: () => {} });
  if (fresh) await pg.initialise();
  await pg.start();
  if (fresh) await pg.createDatabase('managex');
  process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:54330/managex';
  process.env.PORT = process.env.PORT || '8790';
  process.env.MX_ADMIN_PASSWORD = process.env.MX_ADMIN_PASSWORD || 'local-admin-password';
  await require('./app').start();
  const stop = async () => { await pg.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})().catch(e => { console.error(e); process.exit(1); });
