'use strict';
/* End-to-end functional + security regression tests. Run: npm test */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csan-test-'));
Object.assign(process.env, { DATA_DIR: path.join(tmp, 'data'), UPLOAD_DIR: path.join(tmp, 'uploads'), REQUIRE_MFA: 'true', NODE_ENV: 'test' });

const { createPublicApp } = require('../src/public/app');
const { createAdminApp } = require('../src/admin/app');
const { users } = require('../src/admin/users');
const { hotp } = require('../src/lib/crypto');
const { csvCell } = require('../src/admin/routes/inbox');
const config = require('../src/config');
const { openRw } = require('../src/db');

let pub, adm, PUB, ADM;
const ADMIN_PW = 'Initial-Passw0rd!x';
const NEW_PW = 'Str0ng&Unique-Passphrase';

class Client {
  constructor(base) { this.base = base; this.cookies = {}; }
  async req(method, p, { form, multipart, headers = {}, raw = false } = {}) {
    const h = { ...headers };
    const ck = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    if (ck) h.cookie = ck;
    if (method === 'POST' && !('origin' in h)) h.origin = this.base;
    let body;
    if (form) { body = new URLSearchParams(form).toString(); h['content-type'] = 'application/x-www-form-urlencoded'; }
    if (multipart) body = multipart;
    const res = await fetch(this.base + p, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      this.cookies[kv.slice(0, i)] = kv.slice(i + 1);
    }
    const text = raw ? null : await res.text();
    return { status: res.status, headers: res.headers, text, location: res.headers.get('location'), res };
  }
  get(p, o) { return this.req('GET', p, o); }
  post(p, form, o = {}) { return this.req('POST', p, { ...o, form }); }
  async csrf(p) { const r = await this.get(p); const m = /name="_csrf" value="([^"]+)"/.exec(r.text); return m && m[1]; }
}
const totpNow = (secret) => hotp(secret, Math.floor(Date.now() / 30000));

function listen(app) { return new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); }

before(async () => {
  adm = await listen(createAdminApp());
  pub = await listen(createPublicApp());
  ADM = `http://127.0.0.1:${adm.address().port}`;
  PUB = `http://127.0.0.1:${pub.address().port}`;
  config.admin.origin = ADM; // origins are random in tests
  users.create({ username: 'admin', name: 'Admin', email: '', role: 'admin', password: ADMIN_PW, mustChange: true });
  users.create({ username: 'victim', name: 'Victim', email: '', role: 'editor', password: 'Victim-Passw0rd!!', mustChange: false });
});
after(() => { pub.close(); adm.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const admin = () => new Client(ADM);
let session; // fully authenticated admin client, shared by later tests
let mfaSecret;

test('public pages render with hardened headers', async () => {
  const c = new Client(PUB);
  for (const p of ['/', '/about', '/programs', '/news', '/events', '/resources', '/contact', '/for/individuals', '/sitemap.xml', '/robots.txt', '/.well-known/security.txt']) {
    const r = await c.get(p);
    assert.equal(r.status, 200, p);
  }
  const r = await c.get('/');
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe-inline|unsafe-eval/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.equal((await c.get('/does-not-exist')).status, 404);
});

test('public: reflected input is never echoed unescaped', async () => {
  const c = new Client(PUB);
  const payload = '"><script>alert(1)</script>';
  for (const p of [`/news?category=${encodeURIComponent(payload)}`, `/resources?audience=${encodeURIComponent(payload)}`, `/contact?topic=${encodeURIComponent(payload)}`, `/news?page=${encodeURIComponent(payload)}`]) {
    const r = await c.get(p);
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes('<script>alert(1)'), p);
  }
  const r = await c.get('/news?page=99999');
  assert.equal(r.status, 200);
});

test('public: cross-origin form posts are rejected', async () => {
  const c = new Client(PUB);
  const r = await c.post('/contact', { name: 'x' }, { headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('public: contact form validates, stores and escapes input', async () => {
  const c = new Client(PUB);
  const page = await c.get('/contact');
  const t = /name="t" value="([^"]+)"/.exec(page.text)[1];
  await new Promise((r) => setTimeout(r, 2700));
  const bad = await c.post('/contact', { name: 'A', email: 'nope', subject: 'x', message: 'short', t });
  assert.equal(bad.status, 422);
  const ok = await c.post('/contact', { name: '<img src=x onerror=alert(1)>', email: 'test@example.com', subject: 'Hello <b>team</b>', message: 'This is a legitimate test message.', t });
  assert.equal(ok.status, 303);
  // too-fast submissions (bots) are silently dropped
  const fast = await c.get('/contact');
  const t2 = /name="t" value="([^"]+)"/.exec(fast.text)[1];
  await c.post('/contact', { name: 'Bot', email: 'bot@example.com', subject: 'spam', message: 'spam spam spam spam', t: t2 });
});

test('admin: unauthenticated access is redirected and CSRF is enforced', async () => {
  const c = admin();
  const r = await c.get('/');
  assert.equal(r.status, 302); assert.equal(r.location, '/login');
  for (const p of ['/c/articles', '/users', '/settings', '/messages', '/audit', '/subscribers.csv']) {
    assert.equal((await c.get(p)).status, 302, p);
  }
  await c.get('/login');
  const noToken = await c.post('/login', { username: 'admin', password: ADMIN_PW });
  assert.equal(noToken.status, 403);
  const login = await c.get('/login');
  assert.equal(login.headers.get('cache-control'), 'no-store');
  assert.match(login.headers.get('x-robots-tag'), /noindex/);
});

test('admin: wrong passwords give a generic error and lock the account', async () => {
  const c = admin();
  const tok = await c.csrf('/login');
  const unknown = await c.post('/login', { _csrf: tok, username: 'ghost', password: 'whatever' });
  const wrong = await c.post('/login', { _csrf: tok, username: 'victim', password: 'whatever' });
  assert.equal(unknown.status, 401); assert.equal(wrong.status, 401);
  const msg = (t) => /flash-error" role="alert">([^<]+)/.exec(t)[1];
  assert.equal(msg(unknown.text), msg(wrong.text), 'no user enumeration');
  for (let i = 0; i < 4; i++) await c.post('/login', { _csrf: tok, username: 'victim', password: 'wrong' });
  const locked = await c.post('/login', { _csrf: tok, username: 'victim', password: 'Victim-Passw0rd!!' });
  assert.equal(locked.status, 401, 'correct password refused while locked');
  users.unlock(users.byUsername('victim').id);
});

test('admin: first login forces password change, then MFA enrolment', async () => {
  const c = admin();
  const tok = await c.csrf('/login');
  const before = c.cookies.csan_admin;
  const r = await c.post('/login', { _csrf: tok, username: 'admin', password: ADMIN_PW });
  assert.equal(r.status, 303);
  assert.notEqual(c.cookies.csan_admin, before, 'session id rotated on login (no fixation)');
  assert.equal((await c.get('/')).location, '/account/password');
  assert.equal((await c.get('/c/articles')).location, '/account/password');

  let t = await c.csrf('/account/password');
  const weak = await c.post('/account/password', { _csrf: t, current: ADMIN_PW, password: 'short', confirm: 'short' });
  assert.equal(weak.status, 422);
  t = await c.csrf('/account/password');
  const ok = await c.post('/account/password', { _csrf: t, current: ADMIN_PW, password: NEW_PW, confirm: NEW_PW });
  assert.equal(ok.status, 303);
  assert.equal((await c.get('/')).location, '/account/mfa', 'MFA enrolment is mandatory');

  const page = await c.get('/account/mfa');
  mfaSecret = /class="secret">([A-Z2-7 ]+)</.exec(page.text)[1].replace(/ /g, '');
  t = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  const badCode = await c.post('/account/mfa/enable', { _csrf: t, code: '000000' });
  assert.equal(badCode.status, 422);
  t = await c.csrf('/account/mfa');
  const enabled = await c.post('/account/mfa/enable', { _csrf: t, code: totpNow(mfaSecret) });
  assert.equal(enabled.status, 303);
  assert.equal((await c.get('/')).status, 200);
});

test('admin: login requires TOTP and rejects code replay', async () => {
  // wait for the next 30 s window if needed so a fresh code exists
  const u = users.byUsername('admin');
  if (Math.floor(Date.now() / 30000) <= u.mfa_last_step) await new Promise((r) => setTimeout(r, 30000 - (Date.now() % 30000) + 200));
  const c = admin();
  let tok = await c.csrf('/login');
  const r = await c.post('/login', { _csrf: tok, username: 'admin', password: NEW_PW });
  assert.equal(r.location, '/login/mfa');
  assert.equal((await c.get('/')).location, '/login', 'password alone does not grant access');
  tok = await c.csrf('/login/mfa');
  const code = totpNow(mfaSecret);
  const ok = await c.post('/login/mfa', { _csrf: tok, code });
  assert.equal(ok.status, 303);
  assert.equal((await c.get('/')).status, 200);
  session = c;

  const c2 = admin();
  tok = await c2.csrf('/login');
  await c2.post('/login', { _csrf: tok, username: 'admin', password: NEW_PW });
  tok = await c2.csrf('/login/mfa');
  const replay = await c2.post('/login/mfa', { _csrf: tok, code });
  assert.equal(replay.status, 401, 'TOTP replay rejected');
});

test('content: stored XSS is neutralised on the public site', async () => {
  const tok = await session.csrf('/c/articles/new');
  const fd = new FormData();
  fd.append('_csrf', tok);
  fd.append('title', 'XSS <img src=x onerror=alert(1)> test');
  fd.append('category', 'News');
  fd.append('excerpt', '"><svg onload=alert(2)>');
  fd.append('body', '# Hi\n\n<script>alert(3)</script>\n\n[click](javascript:alert(4))\n\n<iframe src="https://evil"></iframe>\n\n<a href="https://ok.example">fine</a>\n\n![x](https://evil.example/x.png)');
  fd.append('published_at', '2020-01-01');
  fd.append('status', 'published');
  const r = await session.req('POST', '/c/articles', { multipart: fd });
  assert.equal(r.status, 303);
  const slug = 'xss-img-src-x-onerror-alert-1-test';
  const page = await new Client(PUB).get('/news/' + slug);
  assert.equal(page.status, 200);
  for (const bad of ['<img src=x onerror', '<svg onload', '<script>alert(3)', 'javascript:', '<iframe', 'evil.example/x.png']) {
    assert.ok(!page.text.includes(bad), `payload leaked: ${bad}`);
  }
  assert.match(page.text, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(page.text, /<a href="https:\/\/ok.example" rel="noopener noreferrer nofollow" target="_blank">fine<\/a>/);
});

test('content: validation rejects bad URLs, enums and dates; search is injection-safe', async () => {
  const tok = await session.csrf('/c/events/new');
  const fd = new FormData();
  for (const [k, v] of Object.entries({ _csrf: tok, title: 'Bad', starts_at: 'not-a-date', mode: 'Hacked', registration_url: 'javascript:alert(1)', status: 'live' })) fd.append(k, v);
  const r = await session.req('POST', '/c/events', { multipart: fd });
  assert.equal(r.status, 422);
  assert.match(r.text, /valid https/);
  const s = await session.get(`/c/articles?q=${encodeURIComponent("' OR 1=1; DROP TABLE articles; --")}&status=published`);
  assert.equal(s.status, 200);
  assert.equal((await session.get('/c/articles')).status, 200, 'table still exists');
  assert.equal((await session.get('/c/users')).status, 404, 'unknown collection names are not reachable');
  assert.equal((await session.get('/c/__proto__')).status, 404);
});

test('uploads: only real images/PDFs accepted, served safely', async () => {
  let tok = await session.csrf('/c/partners/new');
  const fake = new FormData();
  fake.append('_csrf', tok); fake.append('name', 'Fake'); fake.append('tier', 'Community'); fake.append('status', 'draft');
  fake.append('logo', new Blob(['<html><script>alert(1)</script></html>'], { type: 'image/png' }), 'evil.png');
  const r1 = await session.req('POST', '/c/partners', { multipart: fake });
  assert.equal(r1.status, 422);
  assert.match(r1.text, /Unsupported file type/);

  tok = await session.csrf('/c/partners/new');
  const png = fs.readFileSync(path.join(__dirname, '..', 'static', 'img', 'favicon.png'));
  const real = new FormData();
  real.append('_csrf', tok); real.append('name', 'Real Partner'); real.append('tier', 'Community'); real.append('status', 'published');
  real.append('logo', new Blob([png], { type: 'text/html' }), '../../etc/passwd.html');
  const r2 = await session.req('POST', '/c/partners', { multipart: real });
  assert.equal(r2.status, 303);
  const files = fs.readdirSync(process.env.UPLOAD_DIR);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[a-z0-9]+-[a-f0-9]{24}\.png$/, 'random server-side name with detected extension');
  const served = await new Client(PUB).get('/uploads/' + files[0], { raw: true });
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.match(served.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await new Client(PUB).get('/uploads/..%2f..%2fpackage.json')).status, 404);

  const anon = admin();
  await anon.get('/login');
  const fd = new FormData(); fd.append('x', new Blob(['a']), 'a.png');
  assert.equal((await anon.req('POST', '/c/partners', { multipart: fd })).status, 401, 'anonymous uploads never buffered');
});

test('rbac: editors cannot reach administrator features', async () => {
  const c = admin();
  const id = users.byUsername('victim').id;
  users.setMfa(id, 'JBSWY3DPEHPK3PXP', true);
  let tok = await c.csrf('/login');
  await c.post('/login', { _csrf: tok, username: 'victim', password: 'Victim-Passw0rd!!' });
  tok = await c.csrf('/login/mfa');
  const ok = await c.post('/login/mfa', { _csrf: tok, code: totpNow('JBSWY3DPEHPK3PXP') });
  assert.equal(ok.status, 303);
  assert.equal((await c.get('/c/articles')).status, 200);
  for (const p of ['/users', '/settings', '/audit', '/subscribers', '/subscribers.csv', '/users/1']) assert.equal((await c.get(p)).status, 403, p);
  tok = await c.csrf('/');
  const esc = await c.post('/users/' + id, { _csrf: tok, name: 'Victim', role: 'admin', active: 'on' });
  assert.equal(esc.status, 403, 'no privilege escalation');
  assert.equal(users.byId(id).role, 'editor');
});

test('admin: cross-origin POST blocked even with a valid session', async () => {
  const tok = await session.csrf('/settings');
  const r = await session.post('/settings', { _csrf: tok, site_name: 'pwned' }, { headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('security events: rejected requests are written to the log for monitoring', async () => {
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const r = await session.post('/c/articles', { title: 'no token' }); // no _csrf field
    assert.equal(r.status, 403);
  } finally {
    console.warn = warn;
  }
  assert.ok(warnings.some((w) => /\[security\] csrf-rejected ip=\S+ method=POST path=\/c\/articles/.test(w)), warnings.join('\n'));
});

test('admin: messages are escaped and audit log records activity', async () => {
  const list = await session.get('/messages');
  assert.ok(!list.text.includes('<img src=x onerror'));
  assert.match(list.text, /&lt;img src=x onerror/);
  const audit = await session.get('/audit');
  assert.match(audit.text, /login\.failure/);
  assert.match(audit.text, /content\.create/);
});

test('membership: fees are configurable, applications validate, proofs stay private, admin verifies, applicant sees status', async () => {
  // Administrator sets the fee for student membership.
  const saved = await session.post('/settings', { _csrf: await session.csrf('/settings'), fee_student: '600', fee_professional: '2500', fee_corporate: '25000' });
  assert.equal(saved.status, 303);

  const pub = new Client(PUB);
  const page = await pub.get('/join');
  assert.equal(page.status, 200);
  assert.match(page.text, /NPR 600/, 'public fee comes from the admin setting');
  assert.match(page.text, /NPR 25,000/);
  const t = /name="t" value="([^"]+)"/.exec(page.text)[1];
  await new Promise((r) => setTimeout(r, 2700));

  const today = new Date().toISOString().slice(0, 10);
  const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const application = (overrides = {}) => {
    const fd = new FormData();
    const fields = { membership_type: 'student', full_name: 'Sita Sharma', email: 'sita@example.com', phone: '+977 9800000000',
      date_of_birth: '2001-05-14', address: 'Baneshwor, Kathmandu', city: 'Kathmandu', organisation: 'Tribhuvan University',
      student_id: 'TU-2024-1182', payment_reference: 'ESEWA-98765', paid_on: today, declaration: 'on', t, ...overrides };
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    fd.append('proof', new Blob([pngBytes], { type: 'image/png' }), 'receipt.png');
    return fd;
  };

  // A corporate applicant without the required registration number is refused and nothing is stored.
  const invalid = await pub.req('POST', '/join', { multipart: application({ membership_type: 'corporate', organisation: 'Acme Bank' }) });
  assert.equal(invalid.status, 422);
  assert.match(invalid.text, /Company registration number is required/);

  // A complete student application is stored as pending, with the fee snapshot and a private proof.
  const ok = await pub.req('POST', '/join', { multipart: application() });
  assert.equal(ok.status, 303);
  const ref = /ref=(CSAN-[A-F0-9]{8})/.exec(ok.location)[1];
  assert.match((await pub.get(ok.location)).text, new RegExp(ref));
  const inbox = openRw('inbox');
  const row = inbox.prepare('SELECT * FROM memberships WHERE reference = ?').get(ref);
  assert.equal(row.status, 'pending');
  assert.equal(row.fee, 600);
  assert.equal(row.membership_number, '', 'no membership is issued before payment is verified');
  assert.ok(fs.existsSync(path.join(config.membershipProofDir, row.proof_file)), 'proof stored privately');
  assert.equal((await pub.get('/uploads/' + row.proof_file)).status, 404, 'proof is not on the public site');
  assert.equal((await new Client(ADM).get(`/memberships/${row.id}/proof`)).status, 302, 'proof needs an administrator');

  // Administrator reviews the application and verifies the payment.
  const detail = await session.get(`/memberships/${row.id}`);
  assert.equal(detail.status, 200);
  assert.match(detail.text, /Sita Sharma/);
  const proof = await session.get(`/memberships/${row.id}/proof`);
  assert.equal(proof.status, 200);
  assert.equal(proof.headers.get('content-type'), 'image/png');
  const approved = await session.post(`/memberships/${row.id}/approve`, { _csrf: await session.csrf(`/memberships/${row.id}`) });
  assert.equal(approved.status, 303);
  const issued = inbox.prepare('SELECT * FROM memberships WHERE id = ?').get(row.id);
  assert.equal(issued.status, 'approved');
  assert.match(issued.membership_number, /^CSAN-\d{4}-\d{5}$/);
  const list = await session.get('/memberships?status=approved');
  assert.equal(list.status, 200);
  assert.ok(list.text.includes(ref) && list.text.includes(issued.membership_number), 'review list shows the record');
  const csv = await session.get('/memberships.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.ok(csv.text.includes(issued.membership_number));

  // Applicant sees the membership number only with the matching reference and email.
  const status = await pub.post('/join/status', { reference: ref, email: 'sita@example.com' });
  assert.ok(status.text.includes(issued.membership_number), 'applicant sees the issued membership number');
  const wrong = await pub.post('/join/status', { reference: ref, email: 'someone@example.com' });
  assert.match(wrong.text, /No application matches/);
  assert.ok(!wrong.text.includes(issued.membership_number), 'wrong email reveals nothing');

  // A rejected proof gives the applicant the reason and a path to resubmit.
  inbox.prepare(`INSERT INTO memberships (reference, membership_type, fee, full_name, email, phone, date_of_birth, address, city,
    payment_reference, paid_on, proof_file) VALUES ('CSAN-BBBB2222', 'professional', 2500, 'Ram Thapa', 'ram@example.com',
    '+977 9811111111', '1990-01-01', 'Lalitpur 3', 'Lalitpur', 'RX-123', '2026-11-01', 'missing-proof.png')`).run();
  const other = inbox.prepare("SELECT id FROM memberships WHERE reference = 'CSAN-BBBB2222'").get();
  const rejected = await session.post(`/memberships/${other.id}/reject`,
    { _csrf: await session.csrf(`/memberships/${other.id}`), decision_note: 'The amount on the receipt does not match the fee.' });
  assert.equal(rejected.status, 303);
  const rejectedStatus = await pub.post('/join/status', { reference: 'CSAN-BBBB2222', email: 'ram@example.com' });
  assert.match(rejectedStatus.text, /Payment proof not accepted/);
  assert.match(rejectedStatus.text, /does not match the fee/);
  assert.match(rejectedStatus.text, /action="\/join\/proof"/);
});

test('admin: logout destroys the session server-side', async () => {
  const stolen = { ...session.cookies };
  const tok = await session.csrf('/');
  await session.post('/logout', { _csrf: tok });
  const replay = admin(); replay.cookies = stolen;
  assert.equal((await replay.get('/')).status, 302);
});

test('csv export neutralises formula injection', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('a@b.com'), '"a@b.com"');
});
