'use strict';
const { openRw } = require('../db');
const { hashPassword } = require('../lib/crypto');

const db = () => openRw('admin');

const users = {
  byId: (id) => db().prepare('SELECT * FROM users WHERE id = ?').get(id) || null,
  byUsername: (u) => db().prepare('SELECT * FROM users WHERE username = ?').get(String(u)) || null,
  all: () => db().prepare('SELECT id, username, name, email, role, active, mfa_enabled, last_login_at, locked_until, created_at FROM users ORDER BY username').all(),
  countActiveAdmins: () => db().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n,
  create({ username, name, email, role, password, mustChange = true }) {
    const info = db().prepare('INSERT INTO users (username, name, email, role, password_hash, must_change_password) VALUES (?, ?, ?, ?, ?, ?)')
      .run(username, name, email, role, hashPassword(password), mustChange ? 1 : 0);
    return Number(info.lastInsertRowid);
  },
  update(id, { name, email, role, active }) {
    db().prepare('UPDATE users SET name = ?, email = ?, role = ?, active = ? WHERE id = ?').run(name, email, role, active ? 1 : 0, id);
  },
  setPassword(id, password, mustChange = false) {
    db().prepare('UPDATE users SET password_hash = ?, must_change_password = ?, session_version = session_version + 1, failed_attempts = 0, locked_until = 0 WHERE id = ?')
      .run(hashPassword(password), mustChange ? 1 : 0, id);
  },
  recordFailure(id, max, lockMinutes) {
    const u = users.byId(id);
    const attempts = u.failed_attempts + 1;
    const locked = attempts >= max ? Date.now() + lockMinutes * 60000 : 0;
    db().prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(locked ? 0 : attempts, locked, id);
    return locked;
  },
  recordSuccess(id) {
    db().prepare("UPDATE users SET failed_attempts = 0, locked_until = 0, last_login_at = datetime('now') WHERE id = ?").run(id);
  },
  unlock(id) { db().prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?').run(id); },
  setMfa(id, secret, enabled) {
    db().prepare('UPDATE users SET mfa_secret = ?, mfa_enabled = ?, mfa_last_step = 0, session_version = session_version + 1 WHERE id = ?').run(secret, enabled ? 1 : 0, id);
  },
  setMfaStep(id, step) { db().prepare('UPDATE users SET mfa_last_step = ? WHERE id = ?').run(step, id); },
  bumpSessions(id) { db().prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(id); },
  remove(id) { db().prepare('DELETE FROM users WHERE id = ?').run(id); },
};

function audit(req, action, entity = '', entityId = '', detail = '') {
  const u = req && req.user;
  db().prepare('INSERT INTO audit_log (user_id, username, action, entity, entity_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(u ? u.id : null, u ? u.username : (req && req.auditUsername) || '', action, entity, String(entityId), String(detail).slice(0, 500), req ? String(req.ip || '') : '');
}

function auditList({ page = 1, q = '' } = {}) {
  const size = 50;
  const like = '%' + String(q).replace(/[\\%_]/g, (m) => '\\' + m) + '%';
  const where = q ? "WHERE username LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR entity LIKE ? ESCAPE '\\'" : '';
  const params = q ? [like, like, like] : [];
  const total = db().prepare(`SELECT COUNT(*) AS n FROM audit_log ${where}`).get(...params).n;
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(1, page | 0), pages);
  const rows = db().prepare(`SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, size, (p - 1) * size);
  return { rows, total, page: p, pages };
}

module.exports = { users, audit, auditList };
