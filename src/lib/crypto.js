'use strict';
const crypto = require('crypto');

// ---------- Password hashing: scrypt (memory-hard, built into Node, no native add-ons) ----------
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password.normalize('NFKC'), salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, N, r, p, saltB64, keyB64] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const expected = Buffer.from(keyB64, 'base64');
    const key = crypto.scryptSync(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
      N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem,
    });
    return crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

// A hash of a random value, used to equalise login timing when the username does not exist.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

const COMMON = new Set(['password', 'password123', 'qwerty', 'letmein', 'welcome', 'admin', 'nepal', 'kathmandu', 'cybersecurity']);
function passwordProblems(pw, username = '') {
  const problems = [];
  if (typeof pw !== 'string' || pw.length < 12) problems.push('at least 12 characters');
  if (pw && pw.length > 128) problems.push('at most 128 characters');
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(pw || '')).length;
  if (classes < 3) problems.push('at least three of: lowercase, uppercase, digit, symbol');
  const lower = (pw || '').toLowerCase();
  if (username && lower.includes(String(username).toLowerCase())) problems.push('must not contain the username');
  for (const w of COMMON) if (lower.replace(/[^a-z]/g, '') === w) problems.push('too common');
  return problems;
}

// ---------- TOTP (RFC 6238), SHA-1, 30 s, 6 digits - compatible with all authenticator apps ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function generateTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function hotp(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
  return code;
}
/** Returns the matched time-step (for replay protection) or 0 if invalid. */
function verifyTotp(secret, token, lastStep = 0, now = Date.now()) {
  if (!/^\d{6}$/.test(String(token || ''))) return 0;
  const step = Math.floor(now / 30000);
  for (const s of [step - 1, step, step + 1]) {
    if (s <= lastStep) continue; // reject reuse of an already-accepted code
    const a = Buffer.from(hotp(secret, s)); const b = Buffer.from(String(token));
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return s;
  }
  return 0;
}

function randomToken(bytes = 32) { return crypto.randomBytes(bytes).toString('base64url'); }
function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, passwordProblems,
  generateTotpSecret, verifyTotp, hotp, randomToken, safeEqual,
};
