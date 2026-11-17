'use strict';
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') process.loadEnvFile(envFile);

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function list(v) {
  return (v || '').split(',').map((s) => s.trim()).filter(Boolean);
}

const config = {
  root: ROOT,
  isProd,
  dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),
  uploadDir: path.resolve(ROOT, env.UPLOAD_DIR || 'uploads'),

  public: {
    host: env.PUBLIC_HOST || '0.0.0.0',
    port: parseInt(env.PUBLIC_PORT || '3000', 10),
    // Canonical origin of the public site, e.g. https://cybersecurityalliance.org.np
    origin: env.PUBLIC_ORIGIN || `http://localhost:${env.PUBLIC_PORT || 3000}`,
  },
  admin: {
    // Bound to loopback by default: expose only via VPN / reverse proxy with IP allow-listing.
    host: env.ADMIN_HOST || '127.0.0.1',
    port: parseInt(env.ADMIN_PORT || '3001', 10),
    origin: env.ADMIN_ORIGIN || `http://localhost:${env.ADMIN_PORT || 3001}`,
    allowedIps: list(env.ADMIN_ALLOWED_IPS), // empty = no IP restriction at app level
    requireMfa: env.REQUIRE_MFA !== 'false',
    sessionIdleMinutes: parseInt(env.SESSION_IDLE_MINUTES || '30', 10),
    sessionAbsoluteHours: parseInt(env.SESSION_ABSOLUTE_HOURS || '8', 10),
    maxLoginAttempts: 5,
    lockoutMinutes: 15,
  },
  // Number of reverse-proxy hops to trust for X-Forwarded-For (0 = none).
  trustProxy: parseInt(env.TRUST_PROXY || '0', 10),
  sessionSecret: env.SESSION_SECRET || '',
  uploadMaxBytes: parseInt(env.UPLOAD_MAX_MB || '5', 10) * 1024 * 1024,
};

if (isProd) {
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be set to at least 32 random characters in production.');
  }
  if (!config.admin.origin.startsWith('https://')) {
    throw new Error('ADMIN_ORIGIN must be https:// in production.');
  }
}
if (!config.sessionSecret) {
  config.sessionSecret = require('crypto').randomBytes(32).toString('hex');
  console.warn('[config] SESSION_SECRET not set - using an ephemeral secret (sessions reset on restart).');
}

// Membership payment proofs are personal financial records: stored outside the public uploads folder
// and only ever served by the admin application to a signed-in administrator.
config.membershipProofDir = path.join(config.dataDir, 'membership-proofs');

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.uploadDir, { recursive: true });
fs.mkdirSync(config.membershipProofDir, { recursive: true, mode: 0o750 });

module.exports = config;
