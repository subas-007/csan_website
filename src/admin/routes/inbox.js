'use strict';
const express = require('express');
const { openRw } = require('../../db');
const { audit } = require('../users');
const { idParam, flash, requireAdmin } = require('../guards');
const { str } = require('../../lib/content');

/** Neutralises spreadsheet formula injection (CWE-1236) and quotes a CSV cell. */
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

module.exports = function inboxRoutes() {
  const r = express.Router();
  const db = () => openRw('inbox');

  r.get('/messages', (req, res) => {
    const page = Math.max(1, parseInt(str(req.query.page, 6), 10) || 1);
    const total = db().prepare('SELECT COUNT(*) AS n FROM messages').get().n;
    const pages = Math.max(1, Math.ceil(total / 25));
    const rows = db().prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 25 OFFSET ?').all((Math.min(page, pages) - 1) * 25);
    res.render('messages', { title: 'Messages', rows, page: Math.min(page, pages), pages, total });
  });

  r.get('/messages/:id', (req, res, next) => {
    const id = idParam(req.params.id);
    const msg = db().prepare('SELECT * FROM messages WHERE id = ?').get(id);
    if (!msg) return next();
    if (!msg.is_read) db().prepare('UPDATE messages SET is_read = 1 WHERE id = ?').run(id);
    res.render('message', { title: 'Message', msg });
  });

  r.post('/messages/:id/delete', (req, res) => {
    const id = idParam(req.params.id);
    if (db().prepare('DELETE FROM messages WHERE id = ?').run(id).changes) { audit(req, 'message.delete', 'messages', id); flash(req, 'ok', 'Message deleted.'); }
    res.redirect(303, '/messages');
  });

  r.get('/subscribers', requireAdmin, (req, res) => {
    const rows = db().prepare('SELECT * FROM subscribers ORDER BY id DESC LIMIT 500').all();
    const total = db().prepare('SELECT COUNT(*) AS n FROM subscribers').get().n;
    res.render('subscribers', { title: 'Newsletter subscribers', rows, total });
  });

  r.get('/subscribers.csv', requireAdmin, (req, res) => {
    const rows = db().prepare('SELECT email, created_at FROM subscribers ORDER BY id').all();
    audit(req, 'subscribers.export', 'subscribers', '', `${rows.length} rows`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="subscribers.csv"');
    res.send(['email,subscribed_at', ...rows.map((x) => `${csvCell(x.email)},${csvCell(x.created_at)}`)].join('\r\n'));
  });

  r.post('/subscribers/:id/delete', requireAdmin, (req, res) => {
    const id = idParam(req.params.id);
    if (db().prepare('DELETE FROM subscribers WHERE id = ?').run(id).changes) { audit(req, 'subscriber.delete', 'subscribers', id); flash(req, 'ok', 'Subscriber removed.'); }
    res.redirect(303, '/subscribers');
  });

  return r;
};

module.exports.csvCell = csvCell;
