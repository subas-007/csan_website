'use strict';
/**
 * Starts the public website and/or the admin CMS as two separate HTTP listeners.
 *   node server.js          -> both (public on PUBLIC_PORT, admin on ADMIN_PORT)
 *   node server.js public   -> public site only (deploy on the internet-facing host)
 *   node server.js admin    -> admin CMS only (deploy on an internal / VPN-only host)
 */
const config = require('./src/config');

const mode = process.argv[2] || 'all';
const servers = [];

function listen(app, { host, port }, label) {
  const server = app.listen(port, host, () => console.log(`[${label}] listening on http://${host}:${port}`));
  server.headersTimeout = 20000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;
  servers.push(server);
}

if (mode === 'all' || mode === 'admin') {
  const { createAdminApp } = require('./src/admin/app');
  listen(createAdminApp(), config.admin, 'admin');
}
if (mode === 'all' || mode === 'public') {
  const { createPublicApp } = require('./src/public/app');
  listen(createPublicApp(), config.public, 'public');
}
if (!servers.length) {
  console.error('Usage: node server.js [all|public|admin]');
  process.exit(1);
}

function shutdown() {
  servers.forEach((s) => s.close());
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
