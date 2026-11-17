'use strict';
const express = require('express');
const repo = require('../repo');
const { settingsGroups } = require('../../content-types');
const { users, audit, auditList } = require('../users');
const { passwordProblems, randomToken } = require('../../lib/crypto');
const { str, isEmail } = require('../../lib/content');
const { requireAdmin, idParam, flash } = require('../guards');

module.exports = function adminOnlyRoutes() {
  const r = express.Router();
  r.use(['/settings', '/users', '/audit'], requireAdmin);

  // ---------- site settings ----------
  r.get('/settings', (req, res) => res.render('settings', { title: 'Site settings', groups: settingsGroups, values: repo.getSettings(), errors: {} }));
  r.post('/settings', (req, res) => {
    const { data, errors, toRemove } = repo.validateFields(repo.settingFields, req.body, req.files, repo.getSettings());
    if (Object.keys(errors).length) return res.status(422).render('settings', { title: 'Site settings', groups: settingsGroups, values: data, errors });
    repo.saveSettings(data);
    toRemove.forEach(repo.removeUpload);
    audit(req, 'settings.update', 'settings');
    flash(req, 'ok', 'Settings saved. Changes are live on the website.');
    res.redirect(303, '/settings');
  });

  // ---------- users ----------
  r.get('/users', (req, res) => res.render('users', { title: 'Users', rows: users.all(), now: Date.now() }));
  r.get('/users/new', (req, res) => res.render('user-edit', { title: 'New user', item: null, values: { role: 'editor', active: 1 }, errors: {}, tempPassword: '' }));

  function readUser(body, isNew) {
    const values = {
      username: str(body.username, 40).toLowerCase(), name: str(body.name, 100), email: str(body.email, 254),
      role: body.role === 'admin' ? 'admin' : 'editor', active: body.active === 'on' ? 1 : 0,
    };
    const errors = {};
    if (isNew && !/^[a-z0-9._-]{3,40}$/.test(values.username)) errors.username = '3-40 characters: lowercase letters, digits, dot, dash, underscore.';
    if (isNew && !errors.username && users.byUsername(values.username)) errors.username = 'That username is taken.';
    if (values.name.length < 2) errors.name = 'Enter the person’s name.';
    if (values.email && !isEmail(values.email)) errors.email = 'Enter a valid email address.';
    return { values, errors };
  }

  r.post('/users', (req, res) => {
    const { values, errors } = readUser(req.body, true);
    if (Object.keys(errors).length) return res.status(422).render('user-edit', { title: 'New user', item: null, values, errors, tempPassword: '' });
    const temp = randomToken(15) + 'aA1!';
    const id = users.create({ ...values, password: temp, mustChange: true });
    if (!values.active) users.update(id, { ...values });
    audit(req, 'user.create', 'user', id, `${values.username} (${values.role})`);
    res.render('user-created', { title: 'User created', username: values.username, tempPassword: temp });
  });

  r.get('/users/:id', (req, res, next) => {
    const item = users.byId(idParam(req.params.id));
    if (!item) return next();
    res.render('user-edit', { title: 'Edit user', item, values: item, errors: {}, tempPassword: '' });
  });

  r.post('/users/:id', (req, res, next) => {
    const item = users.byId(idParam(req.params.id));
    if (!item) return next();
    const { values, errors } = readUser(req.body, false);
    const self = item.id === req.user.id;
    if (self && (values.role !== item.role || !values.active)) errors.role = 'You cannot change your own role or deactivate yourself.';
    const losingAdmin = item.role === 'admin' && item.active && (values.role !== 'admin' || !values.active);
    if (losingAdmin && users.countActiveAdmins() <= 1) errors.role = 'At least one active administrator is required.';
    if (Object.keys(errors).length) return res.status(422).render('user-edit', { title: 'Edit user', item, values: { ...item, ...values }, errors, tempPassword: '' });
    users.update(item.id, values);
    if (values.role !== item.role || !values.active) { users.bumpSessions(item.id); req.app.locals.store.destroyAllForUser(item.id); }
    audit(req, 'user.update', 'user', item.id, `${item.username}: role=${values.role} active=${values.active}`);
    flash(req, 'ok', 'User updated.');
    res.redirect(303, `/users/${item.id}`);
  });

  r.post('/users/:id/reset-password', (req, res, next) => {
    const item = users.byId(idParam(req.params.id));
    if (!item) return next();
    if (item.id === req.user.id) { flash(req, 'error', 'Use "My account" to change your own password.'); return res.redirect(303, `/users/${item.id}`); }
    const temp = randomToken(15) + 'aA1!';
    users.setPassword(item.id, temp, true);
    req.app.locals.store.destroyAllForUser(item.id);
    audit(req, 'user.password_reset', 'user', item.id, item.username);
    res.render('user-created', { title: 'Password reset', username: item.username, tempPassword: temp });
  });

  r.post('/users/:id/reset-mfa', (req, res, next) => {
    const item = users.byId(idParam(req.params.id));
    if (!item) return next();
    users.setMfa(item.id, '', false);
    req.app.locals.store.destroyAllForUser(item.id);
    audit(req, 'user.mfa_reset', 'user', item.id, item.username);
    if (item.id === req.user.id) return res.redirect(303, '/login');
    flash(req, 'ok', 'MFA reset. The user must enrol again at next sign-in.');
    res.redirect(303, `/users/${item.id}`);
  });

  r.post('/users/:id/unlock', (req, res, next) => {
    const item = users.byId(idParam(req.params.id));
    if (!item) return next();
    users.unlock(item.id);
    audit(req, 'user.unlock', 'user', item.id, item.username);
    flash(req, 'ok', 'Account unlocked.');
    res.redirect(303, `/users/${item.id}`);
  });

  r.post('/users/:id/delete', (req, res, next) => {
    const item = users.byId(idParam(req.params.id));
    if (!item) return next();
    if (item.id === req.user.id) { flash(req, 'error', 'You cannot delete your own account.'); return res.redirect(303, '/users'); }
    if (item.role === 'admin' && item.active && users.countActiveAdmins() <= 1) { flash(req, 'error', 'At least one active administrator is required.'); return res.redirect(303, '/users'); }
    req.app.locals.store.destroyAllForUser(item.id);
    users.remove(item.id);
    audit(req, 'user.delete', 'user', item.id, item.username);
    flash(req, 'ok', 'User deleted.');
    res.redirect(303, '/users');
  });

  // ---------- audit log ----------
  r.get('/audit', (req, res) => {
    const q = str(req.query.q, 60);
    res.render('audit', { title: 'Audit log', result: auditList({ page: parseInt(str(req.query.page, 6), 10) || 1, q }), q });
  });

  return r;
};
