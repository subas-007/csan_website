'use strict';
const express = require('express');
const QRCode = require('qrcode');
const { users, audit } = require('../users');
const { verifyPassword, passwordProblems, generateTotpSecret, verifyTotp } = require('../../lib/crypto');
const { str } = require('../../lib/content');
const { flash } = require('../guards');
const config = require('../../config');

module.exports = function accountRoutes() {
  const r = express.Router();

  r.get('/account', (req, res) => res.render('account', { title: 'My account' }));

  r.get('/account/password', (req, res) => res.render('password', { title: 'Change password', errors: [] }));
  r.post('/account/password', (req, res) => {
    const u = req.user;
    const current = typeof req.body.current === 'string' ? req.body.current.slice(0, 256) : '';
    const next1 = typeof req.body.password === 'string' ? req.body.password : '';
    const next2 = typeof req.body.confirm === 'string' ? req.body.confirm : '';
    const errors = [];
    if (!verifyPassword(current, u.password_hash)) errors.push('Your current password is incorrect.');
    const problems = passwordProblems(next1, u.username);
    if (problems.length) errors.push('New password needs: ' + problems.join('; ') + '.');
    if (next1 !== next2) errors.push('The new passwords do not match.');
    if (next1 && next1 === current) errors.push('The new password must be different from the current one.');
    if (errors.length) return res.status(422).render('password', { title: 'Change password', errors });
    users.setPassword(u.id, next1, false);
    req.app.locals.store.destroyAllForUser(u.id); // sign out every other session
    audit(req, 'password.change', 'user', u.id);
    req.session.regenerate(() => {
      const fresh = users.byId(u.id);
      req.session.userId = fresh.id; req.session.sv = fresh.session_version; req.session.createdAt = Date.now();
      flash(req, 'ok', 'Password changed. Other sessions have been signed out.');
      res.redirect(303, fresh.mfa_enabled || !config.admin.requireMfa ? '/account' : '/account/mfa');
    });
  });

  r.get('/account/mfa', async (req, res, next) => {
    try {
      const u = req.user;
      if (u.mfa_enabled) return res.render('mfa-setup', { title: 'Two-factor authentication', enabled: true, qr: '', secret: '', error: '' });
      if (!req.session.mfaSetupSecret) req.session.mfaSetupSecret = generateTotpSecret();
      const secret = req.session.mfaSetupSecret;
      const uri = `otpauth://totp/${encodeURIComponent('CSAN Admin:' + u.username)}?secret=${secret}&issuer=${encodeURIComponent('CSAN Admin')}&algorithm=SHA1&digits=6&period=30`;
      const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220, color: { dark: '#0b2f63', light: '#ffffff' } });
      res.render('mfa-setup', { title: 'Two-factor authentication', enabled: false, qr, secret, error: '' });
    } catch (e) { next(e); }
  });

  r.post('/account/mfa/enable', async (req, res, next) => {
    try {
      const secret = req.session.mfaSetupSecret;
      if (!secret) return res.redirect(303, '/account/mfa');
      const step = verifyTotp(secret, str(req.body.code, 10).replace(/\s/g, ''));
      if (!step) {
        const uri = `otpauth://totp/${encodeURIComponent('CSAN Admin:' + req.user.username)}?secret=${secret}&issuer=${encodeURIComponent('CSAN Admin')}`;
        const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220, color: { dark: '#0b2f63', light: '#ffffff' } });
        return res.status(422).render('mfa-setup', { title: 'Two-factor authentication', enabled: false, qr, secret, error: 'That code did not match. Check the time on your phone and try again.' });
      }
      users.setMfa(req.user.id, secret, true);
      users.setMfaStep(req.user.id, step);
      delete req.session.mfaSetupSecret;
      req.session.sv = users.byId(req.user.id).session_version;
      audit(req, 'mfa.enable', 'user', req.user.id);
      flash(req, 'ok', 'Two-factor authentication is now enabled.');
      res.redirect(303, '/');
    } catch (e) { next(e); }
  });

  r.post('/account/mfa/disable', (req, res) => {
    if (config.admin.requireMfa) { flash(req, 'error', 'MFA is mandatory on this system and cannot be disabled.'); return res.redirect(303, '/account/mfa'); }
    const pw = typeof req.body.password === 'string' ? req.body.password.slice(0, 256) : '';
    if (!verifyPassword(pw, req.user.password_hash)) { flash(req, 'error', 'Password incorrect - MFA not changed.'); return res.redirect(303, '/account/mfa'); }
    users.setMfa(req.user.id, '', false);
    req.session.sv = users.byId(req.user.id).session_version;
    audit(req, 'mfa.disable', 'user', req.user.id);
    flash(req, 'ok', 'Two-factor authentication disabled.');
    res.redirect(303, '/account');
  });

  return r;
};
