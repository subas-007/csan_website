'use strict';
const helmet = require('helmet');
const config = require('../config');

/** Strict security headers. No inline scripts/styles anywhere in the code base, so CSP needs no 'unsafe-*'. */
function securityHeaders({ allowDataImages = false } = {}) {
  const imgSrc = ["'self'"];
  if (allowDataImages) imgSrc.push('data:'); // admin MFA QR code only
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc,
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(config.isProd ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: config.isProd ? { maxAge: 63072000, includeSubDomains: true, preload: false } : false,
    xFrameOptions: { action: 'deny' },
  });
}

function permissionsPolicy(req, res, next) {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  next();
}

/** Rejects state-changing requests whose Origin/Referer is not our own origin (defence in depth vs CSRF). */
function sameOriginOnly(allowedOrigin) {
  const allowed = new URL(allowedOrigin).origin;
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    const referer = req.get('referer');
    let src = origin && origin !== 'null' ? origin : null;
    if (!src && referer) { try { src = new URL(referer).origin; } catch { src = null; } }
    const selfOrigin = `${req.protocol}://${req.get('host')}`;
    if (src && (src === allowed || src === selfOrigin)) return next();
    res.status(403);
    return next(Object.assign(new Error('Cross-origin request blocked'), { status: 403, expose: true }));
  };
}

/** Optional application-level IP allow-list for the admin CMS. */
function ipAllowList(ips) {
  if (!ips.length) return (req, res, next) => next();
  const set = new Set(ips);
  return (req, res, next) => {
    const ip = (req.ip || '').replace(/^::ffff:/, '');
    if (set.has(ip)) return next();
    res.status(404).type('text').send('Not found');
  };
}

function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
}

module.exports = { securityHeaders, permissionsPolicy, sameOriginOnly, ipAllowList, noStore };
