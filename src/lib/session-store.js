'use strict';
const session = require('express-session');

/** Minimal SQLite-backed session store (admin.db). Expired sessions are purged periodically. */
class SqliteStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.q = {
      get: db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?'),
      set: db.prepare('INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires'),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      touch: db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?'),
      purge: db.prepare('DELETE FROM sessions WHERE expires < ?'),
      destroyUser: db.prepare("DELETE FROM sessions WHERE json_extract(sess, '$.userId') = ?"),
    };
    this.timer = setInterval(() => this.q.purge.run(Date.now()), 10 * 60 * 1000);
    this.timer.unref();
  }
  expiry(sess) {
    const e = sess && sess.cookie && sess.cookie.expires;
    return e ? new Date(e).getTime() : Date.now() + 30 * 60 * 1000;
  }
  get(sid, cb) {
    try {
      const row = this.q.get.get(sid);
      if (!row) return cb(null, null);
      if (row.expires < Date.now()) { this.q.destroy.run(sid); return cb(null, null); }
      cb(null, JSON.parse(row.sess));
    } catch (e) { cb(e); }
  }
  set(sid, sess, cb = () => {}) {
    try { this.q.set.run(sid, JSON.stringify(sess), this.expiry(sess)); cb(null); } catch (e) { cb(e); }
  }
  destroy(sid, cb = () => {}) {
    try { this.q.destroy.run(sid); cb(null); } catch (e) { cb(e); }
  }
  touch(sid, sess, cb = () => {}) {
    try { this.q.touch.run(this.expiry(sess), sid); cb(null); } catch (e) { cb(e); }
  }
  destroyAllForUser(userId) { this.q.destroyUser.run(userId); }
}

module.exports = SqliteStore;
