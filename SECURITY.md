# Security design

These controls map to the OWASP Top 10 (2021) and the OWASP ASVS. Each one marked ✅ is covered by `npm test`.

## Architecture and least privilege
* The **public site and the CMS are separate listeners**. The admin listener binds to `127.0.0.1` by default. It can run on another host (`node server.js admin`) and has an optional app-level IP allow-list (`ADMIN_ALLOWED_IPS`).
* There are **three databases**. The public process opens `content.db` **read-only**. It can only insert into `inbox.db`, and it **never opens `admin.db`**, which holds credentials, sessions and the audit log. A compromise of the public site therefore can't deface content or reach password hashes.
* The systemd unit uses `ProtectSystem=strict`, an empty capability set and write access only to `data/` and `uploads/`. The Docker image runs as the non-root `node` user.

## Authentication (A07)
* Passwords are hashed with **scrypt** (N=2^15, r=8, p=1, 16-byte salt) and checked with a constant-time compare. Unknown users go through a dummy hash, so timing doesn't reveal whether a username exists. ✅
* Password policy: at least 12 characters, at least three character classes, must not contain the username, common passwords rejected. ✅
* **Mandatory TOTP MFA** (RFC 6238) is enforced before any CMS access. A code can't be reused, five failed codes end the attempt, and the half-authenticated state expires after five minutes. ✅
* An account locks for 15 minutes after five failed attempts. Login is also rate-limited per IP. All sign-in errors show the same generic message. ✅
* One-time passwords are generated for new users and for resets, and must be changed at first sign-in. ✅

## Sessions
* Sessions are stored server-side in SQLite. The cookie is `HttpOnly`, `SameSite=Strict` and `Secure`, using the `__Host-` prefix in production.
* The session ID is regenerated at login (prevents session fixation) ✅. Sessions expire after 30 minutes idle and 8 hours absolute.
* Each user has a `session_version`. Changing a password, role or MFA setting, deactivating an account, or an admin reset revokes all of that user's sessions immediately. Logout destroys the session on the server. ✅

## Access control (A01)
* Editors manage content and messages. Users, settings, subscribers and the audit log are restricted to administrators. ✅
* Guard rails prevent self-demotion, self-deletion and removing the last active administrator.
* Collection and column names come only from the server-side schema, never from the request. ✅

## Injection and XSS (A03)
* Every SQL statement uses bound parameters. Search wildcards are escaped. ✅
* EJS auto-escapes all output. Markdown is rendered and then passed through a strict **sanitize-html allow-list**: no raw HTML, no `javascript:` links, and images only from `/uploads/`. External links get `rel="noopener noreferrer nofollow"`. ✅
* **Strict CSP**: `script-src 'self'` with no `unsafe-inline` or `unsafe-eval`, `frame-ancestors 'none'`, `object-src 'none'` and `base-uri 'none'`. There are no inline scripts or styles anywhere. ✅
* CSV export neutralises spreadsheet formulas (CWE-1236). ✅

## CSRF
* A synchroniser token is checked on every CMS POST ✅. On top of that, `Origin`/`Referer` validation applies on both apps, and `SameSite=Strict` applies to the admin cookie. ✅

## File uploads
* The file type is detected from its **magic bytes**. Only JPG, PNG, WEBP and GIF images, plus PDFs for resources, are accepted. **SVG and HTML are rejected.** ✅
* Files are saved under random server-generated names, and the client-supplied filename is ignored. The size limit is configurable (default 5 MB). Uploads from users who aren't signed in are refused before any file is buffered. ✅
* Uploaded files are served with `nosniff`, a `sandbox` CSP and `Content-Disposition: attachment` for PDFs. ✅

## Abuse protection
* Public forms use per-IP rate limits, a honeypot field and an HMAC-signed timestamp token that rejects bot-speed or stale submissions. All input has length limits, and parameter pollution is blocked.
* Body sizes are capped (20 KB public, 200 KB admin forms). Server header and request timeouts are set.

## Headers and transport (A05)
* Helmet is configured with HSTS (production only), `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, a restrictive `Permissions-Policy` and `Cross-Origin-Resource-Policy`. `X-Powered-By` is removed. ✅
* CMS pages send `Cache-Control: no-store` and `X-Robots-Tag: noindex`. ✅
* The app refuses to start in production without a strong `SESSION_SECRET` and an `https://` admin origin.

## Logging (A09)
* The audit log records sign-in successes and failures, MFA events, lockouts, password and MFA resets, every content/settings/user change, deletions and exports, each with user, IP and timestamp. ✅
* Errors return generic messages to clients, and stack traces go only to the server log.

## Other
* `/.well-known/security.txt` is published for vulnerability disclosure.
* `npm audit` reports 0 known vulnerabilities at delivery. The project has no build pipeline and few dependencies, which keeps the supply-chain surface small.

## Recommended operational controls (outside the app)
WAF or rate limiting at nginx/Cloudflare, VPN-only access to the CMS, encrypted off-site backups of `data/` and `uploads/`, log forwarding to your SIEM, an external VA/PT before go-live, and dependency updates on a regular schedule.
