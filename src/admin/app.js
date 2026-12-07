'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { openRw } = require('../db');
const SqliteStore = require('../lib/session-store');
const { securityHeaders, permissionsPolicy, sameOriginOnly, ipAllowList, noStore, securityEvent } = require('../lib/http-security');
const { randomToken, safeEqual } = require('../lib/crypto');
const { icon, fmtDate, isSafeUrl } = require('../lib/content');
const { upload, serveUploads } = require('../lib/uploads');
const { users } = require('./users');
const { types } = require('../content-types');

function createAdminApp() {
  openRw('content'); openRw('inbox');
  const store = new SqliteStore(openRw('admin'));

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views', 'admin'));
  if (config.isProd) app.set('view cache', true);
  app.locals.store = store;

  app.use(ipAllowList(config.admin.allowedIps));
  app.use(securityHeaders({ allowDataImages: true }));
  app.use(permissionsPolicy);
  app.use((req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });
  app.use('/static', express.static(path.join(config.root, 'static'), { index: false, dotfiles: 'deny' }));
  app.use('/uploads', serveUploads(express));
  app.get('/robots.txt', (req, res) => res.type('text').send('User-agent: *\nDisallow: /\n'));
  app.use(noStore);

  app.use(session({
    name: config.isProd ? '__Host-csan_admin' : 'csan_admin',
    secret: config.sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    unset: 'destroy',
    // Secure follows the origin's scheme, so it cannot be left off when the CMS is served over HTTPS.
    cookie: { httpOnly: true, sameSite: 'strict', secure: config.admin.origin.startsWith('https://'), path: '/', maxAge: config.admin.sessionIdleMinutes * 60 * 1000 },
  }));

  // ---- body parsing (urlencoded or multipart) followed by CSRF validation on every state change ----
  const urlencoded = express.urlencoded({ extended: false, limit: '200kb', parameterLimit: 100 });
  const multipart = upload.any();
  app.use(sameOriginOnly(config.admin.origin));
  app.use((req, res, next) => {
    if (req.method !== 'POST') return next();
    const isMultipart = req.is('multipart/form-data');
    // Never buffer file uploads for unauthenticated clients.
    if (isMultipart && !req.session.userId) return next(Object.assign(new Error('Not signed in.'), { status: 401, expose: true }));
    const parser = isMultipart ? multipart : urlencoded;
    parser(req, res, (err) => {
      if (err) {
        err.status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        err.expose = true;
        if (err.code === 'LIMIT_FILE_SIZE') err.message = `File too large (max ${Math.round(config.uploadMaxBytes / 1048576)} MB).`;
        return next(err);
      }
      req.body = req.body || {};
      if (!req.session.csrf || !safeEqual(req.body._csrf, req.session.csrf)) {
        securityEvent(req, 'csrf-rejected');
        return next(Object.assign(new Error('Your form session expired or was invalid. Please reload the page and try again.'), { status: 403, expose: true }));
      }
      next();
    });
  });

  // ---- locals ----
  app.use((req, res, next) => {
    if (!req.session.csrf) req.session.csrf = randomToken();
    res.locals.csrf = req.session.csrf;
    res.locals.icon = icon;
    res.locals.fmtDate = fmtDate;
    res.locals.types = types;
    res.locals.path = req.path;
    res.locals.publicOrigin = config.public.origin;
    res.locals.safeUrl = (u) => (u && isSafeUrl(u) ? u : '#');
    res.locals.flash = req.session.flash || null;
    delete req.session.flash;
    res.locals.user = null;
    res.locals.title = '';
    next();
  });

  // ---- resolve the signed-in user, enforcing idle/absolute timeouts and server-side revocation ----
  app.use((req, res, next) => {
    const sid = req.session;
    if (!sid.userId) return next();
    const u = users.byId(sid.userId);
    const expired = Date.now() - (sid.createdAt || 0) > config.admin.sessionAbsoluteHours * 3600 * 1000;
    if (!u || !u.active || u.session_version !== sid.sv || expired) {
      return req.session.regenerate(() => { req.session.flash = { type: 'info', text: 'Your session has ended. Please sign in again.' }; res.redirect('/login'); });
    }
    req.user = u;
    res.locals.user = u;
    next();
  });

  app.locals.flash = (req, type, text) => { req.session.flash = { type, text }; };

  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => { securityEvent(req, 'login-rate-limited'); res.status(429).render('login', { title: 'Sign in', error: 'Too many attempts from your network. Try again in 15 minutes.', username: '' }); } });

  app.use(require('./routes/auth')({ loginLimiter }));

  // Everything below requires a fully authenticated user (password + MFA if enabled).
  app.use((req, res, next) => {
    if (!req.user) return res.redirect('/login');
    const u = req.user;
    const allowedDuringSetup = ['/account/password', '/account/mfa', '/account/mfa/enable', '/logout'];
    if (u.must_change_password && !allowedDuringSetup.includes(req.path)) return res.redirect('/account/password');
    if (!u.must_change_password && config.admin.requireMfa && !u.mfa_enabled && !allowedDuringSetup.includes(req.path)) return res.redirect('/account/mfa');
    next();
  });

  app.use(require('./routes/account')());
  app.use(require('./routes/dashboard')());
  app.use(require('./routes/content')());
  app.use(require('./routes/inbox')());
  app.use(require('./routes/memberships')());
  app.use(require('./routes/admin-only')());

  app.use((req, res) => res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error('[admin]', err);
    res.status(status);
    const message = err.expose && status < 500 ? err.message : 'An unexpected error occurred. It has been logged.';
    if (!res.locals.icon) return res.type('text').send(message);
    res.render('error', { title: 'Error', message });
  });

  return app;
}

module.exports = { createAdminApp };
