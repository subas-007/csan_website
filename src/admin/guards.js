'use strict';
/** Route guard for administrator-only features. */
function requireAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') return next();
  res.status(403).render('error', { title: 'Forbidden', message: 'You need the administrator role for this page.' });
}

/** Parses a positive integer id route param or returns 0. */
function idParam(v) { return /^\d{1,10}$/.test(String(v)) ? parseInt(v, 10) : 0; }

function flash(req, type, text) { req.session.flash = { type, text }; }

module.exports = { requireAdmin, idParam, flash };
