'use strict';
/**
 * Break-glass recovery for a locked-out CMS user (run on the server shell):
 *   npm run reset-password -- --user=admin            -> new one-time password, unlocks account
 *   npm run reset-password -- --user=admin --reset-mfa -> also clears MFA so it can be re-enrolled
 */
const { openRw } = require('./db');
const { users } = require('./admin/users');
const { randomToken } = require('./lib/crypto');

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
openRw('admin');
const u = typeof args.user === 'string' ? users.byUsername(args.user) : null;
if (!u) { console.error('Usage: npm run reset-password -- --user=<username> [--reset-mfa]'); process.exit(1); }
const pw = randomToken(15) + 'aA1!';
users.setPassword(u.id, pw, true);
if (args['reset-mfa']) users.setMfa(u.id, '', false);
openRw('admin').prepare("DELETE FROM sessions WHERE json_extract(sess, '$.userId') = ?").run(u.id);
openRw('admin').prepare("INSERT INTO audit_log (username, action, entity, entity_id, detail, ip) VALUES (?, 'cli.password_reset', 'user', ?, ?, 'local-cli')")
  .run(u.username, String(u.id), args['reset-mfa'] ? 'password + MFA reset' : 'password reset');
console.log(`One-time password for ${u.username}: ${pw}\n(must be changed at next sign-in${args['reset-mfa'] ? '; MFA must be re-enrolled' : ''})`);
