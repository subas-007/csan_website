'use strict';
const express = require('express');
const config = require('../../config');
const { users, audit } = require('../users');
const { verifyPassword, DUMMY_HASH, verifyTotp, randomToken } = require('../../lib/crypto');
const { str } = require('../../lib/content');

const GENERIC = 'Invalid username or password, or the account is temporarily locked.';
const MFA_WINDOW_MS = 5 * 60 * 1000;

module.exports = function authRoutes({ loginLimiter }) {
  const r = express.Router();

  /** Regenerates the session id (prevents fixation) and establishes the authenticated session. */
  function establish(req, res, u, cb) {
    req.session.regenerate((err) => {
      if (err) return cb(err);
      req.session.userId = u.id;
      req.session.sv = u.session_version;
      req.session.createdAt = Date.now();
      req.session.csrf = randomToken();
      users.recordSuccess(u.id);
      req.user = u;
      audit(req, 'login.success');
      req.session.save(cb);
    });
  }

  r.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    res.render('login', { title: 'Sign in', error: '', username: '' });
  });

  r.post('/login', loginLimiter, (req, res, next) => {
    const username = str(req.body.username, 64);
    const password = typeof req.body.password === 'string' ? req.body.password.slice(0, 256) : '';
    const u = username ? users.byUsername(username) : null;
    // Always run one scrypt verification so response time does not reveal whether the user exists.
    const ok = verifyPassword(password, u ? u.password_hash : DUMMY_HASH);
    const fail = (detail) => {
      req.auditUsername = username;
      audit(req, 'login.failure', 'user', u ? u.id : '', detail);
      res.status(401).render('login', { title: 'Sign in', error: GENERIC, username });
    };
    if (!u) return fail('unknown user');
    if (!u.active) return fail('inactive account');
    if (u.locked_until > Date.now()) return fail('account locked');
    if (!ok) {
      const locked = users.recordFailure(u.id, config.admin.maxLoginAttempts, config.admin.lockoutMinutes);
      return fail(locked ? 'bad password - account locked' : 'bad password');
    }
    if (u.mfa_enabled) {
      return req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.pendingUserId = u.id;
        req.session.pendingAt = Date.now();
        req.session.mfaTries = 0;
        req.session.csrf = randomToken();
        res.redirect(303, '/login/mfa');
      });
    }
    establish(req, res, u, (err) => (err ? next(err) : res.redirect(303, '/')));
  });

  function pending(req) {
    const s = req.session;
    if (!s.pendingUserId || Date.now() - (s.pendingAt || 0) > MFA_WINDOW_MS) return null;
    const u = users.byId(s.pendingUserId);
    return u && u.active && u.mfa_enabled ? u : null;
  }

  r.get('/login/mfa', (req, res) => {
    if (!pending(req)) return res.redirect('/login');
    res.render('mfa', { title: 'Verification', error: '' });
  });

  r.post('/login/mfa', loginLimiter, (req, res, next) => {
    const u = pending(req);
    if (!u) return res.redirect(303, '/login');
    const step = verifyTotp(u.mfa_secret, str(req.body.code, 10).replace(/\s/g, ''), u.mfa_last_step);
    if (!step) {
      req.session.mfaTries = (req.session.mfaTries || 0) + 1;
      req.user = u;
      audit(req, 'mfa.failure', 'user', u.id);
      req.user = undefined;
      if (req.session.mfaTries >= 5) {
        users.recordFailure(u.id, config.admin.maxLoginAttempts, config.admin.lockoutMinutes);
        return req.session.regenerate(() => res.status(401).render('login', { title: 'Sign in', error: 'Too many incorrect codes. Please sign in again.', username: '' }));
      }
      return res.status(401).render('mfa', { title: 'Verification', error: 'That code is not valid. Try the current code from your authenticator app.' });
    }
    users.setMfaStep(u.id, step);
    establish(req, res, users.byId(u.id), (err) => (err ? next(err) : res.redirect(303, '/')));
  });

  r.post('/logout', (req, res) => {
    if (req.user) audit(req, 'logout');
    req.session.destroy(() => {
      res.clearCookie(config.isProd ? '__Host-csan_admin' : 'csan_admin', { path: '/' });
      res.redirect(303, '/login');
    });
  });

  return r;
};
