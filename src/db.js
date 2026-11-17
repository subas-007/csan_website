'use strict';
/**
 * Three separate SQLite databases give least-privilege separation:
 *   content.db - published site content + settings. Public site opens it READ-ONLY.
 *   inbox.db   - contact messages + newsletter subscribers. Public site may only INSERT here.
 *   admin.db   - CMS users, sessions, audit log. Never opened by the public site.
 * Every query in the code base uses bound parameters; no SQL is built from user input.
 */
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');

const files = {
  content: path.join(config.dataDir, 'content.db'),
  inbox: path.join(config.dataDir, 'inbox.db'),
  admin: path.join(config.dataDir, 'admin.db'),
};

const SCHEMA = {
  content: `
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS articles (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, category TEXT NOT NULL,
      excerpt TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', cover_image TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, featured INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, summary TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'In-person',
      starts_at TEXT NOT NULL, ends_at TEXT NOT NULL DEFAULT '', registration_url TEXT NOT NULL DEFAULT '',
      cover_image TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS programs (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, icon TEXT NOT NULL DEFAULT 'shield',
      summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL DEFAULT 'all',
      sort_order INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS resources (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'Guide',
      audience TEXT NOT NULL DEFAULT 'all', url TEXT NOT NULL DEFAULT '', file TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS partners (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, logo TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '',
      tier TEXT NOT NULL DEFAULT 'Community', sort_order INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS team (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '',
      photo TEXT NOT NULL DEFAULT '', linkedin TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_articles_pub ON articles(status, published_at);
    CREATE INDEX IF NOT EXISTS idx_events_start ON events(status, starts_at);
  `,
  inbox: `
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, organization TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL, message TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS subscribers (
      id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS memberships (
      id INTEGER PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
      membership_type TEXT NOT NULL CHECK (membership_type IN ('student','professional','corporate')),
      fee INTEGER NOT NULL,
      full_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, date_of_birth TEXT NOT NULL,
      address TEXT NOT NULL, city TEXT NOT NULL,
      organisation TEXT NOT NULL DEFAULT '', designation TEXT NOT NULL DEFAULT '',
      student_id TEXT NOT NULL DEFAULT '', company_reg_no TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '',
      interests TEXT NOT NULL DEFAULT '', motivation TEXT NOT NULL DEFAULT '',
      payment_reference TEXT NOT NULL, paid_on TEXT NOT NULL,
      proof_file TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      membership_number TEXT NOT NULL DEFAULT '', decision_note TEXT NOT NULL DEFAULT '',
      decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_memberships_status ON memberships(status, id);
  `,
  admin: `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '', role TEXT NOT NULL CHECK (role IN ('admin','editor')),
      password_hash TEXT NOT NULL, must_change_password INTEGER NOT NULL DEFAULT 1,
      mfa_secret TEXT NOT NULL DEFAULT '', mfa_enabled INTEGER NOT NULL DEFAULT 0, mfa_last_step INTEGER NOT NULL DEFAULT 0,
      failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1, session_version INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires);
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY, user_id INTEGER, username TEXT NOT NULL DEFAULT '', action TEXT NOT NULL,
      entity TEXT NOT NULL DEFAULT '', entity_id TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(created_at);
  `,
};

const handles = {};

function openRw(name) {
  if (handles[name + ':rw']) return handles[name + ':rw'];
  const db = new Database(files[name]);
  // content.db stays in rollback-journal mode so the public read-only handle never needs -shm write access.
  db.pragma(name === 'content' ? 'journal_mode = DELETE' : 'journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA[name]);
  handles[name + ':rw'] = db;
  return db;
}

function openRo(name) {
  if (handles[name + ':ro']) return handles[name + ':ro'];
  // Ensure the file + schema exist using a short-lived, separate connection.
  const init = new Database(files[name]);
  if (name === 'content') init.pragma('journal_mode = DELETE');
  init.exec(SCHEMA[name]);
  init.close();
  const db = new Database(files[name], { readonly: true, fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  handles[name + ':ro'] = db;
  return db;
}

module.exports = { openRw, openRo, files };
