'use strict';
const express = require('express');
const repo = require('../repo');
const { openRw } = require('../../db');
const { users, auditList } = require('../users');
const config = require('../../config');

module.exports = function dashboardRoutes() {
  const r = express.Router();
  r.get('/', (req, res) => {
    const inbox = openRw('inbox');
    const content = openRw('content');
    res.render('dashboard', {
      title: 'Dashboard',
      counts: repo.counts(),
      unread: inbox.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_read = 0').get().n,
      subscribers: inbox.prepare('SELECT COUNT(*) AS n FROM subscribers').get().n,
      pendingMemberships: req.user.role === 'admin' ? inbox.prepare("SELECT COUNT(*) AS n FROM memberships WHERE status = 'pending'").get().n : 0,
      recentMessages: inbox.prepare('SELECT id, name, subject, created_at, is_read FROM messages ORDER BY id DESC LIMIT 5').all(),
      drafts: content.prepare("SELECT 'articles' AS type, id, title, updated_at FROM articles WHERE status = 'draft' UNION ALL SELECT 'events', id, title, updated_at FROM events WHERE status = 'draft' ORDER BY updated_at DESC LIMIT 5").all(),
      activity: req.user.role === 'admin' ? auditList({ page: 1 }).rows.slice(0, 8) : [],
      security: req.user.role === 'admin' ? {
        users: users.all(),
        requireMfa: config.admin.requireMfa,
        isProd: config.isProd,
        adminBoundLocal: ['127.0.0.1', '::1', 'localhost'].includes(config.admin.host),
        ipAllowList: config.admin.allowedIps.length > 0,
      } : null,
    });
  });
  return r;
};
