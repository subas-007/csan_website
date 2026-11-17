# Cyber Security Alliance Nepal: Website + Admin CMS

A modern public website for **Cyber Security Alliance Nepal**, plus a **separate, hardened content management system** for administrators. Its colours and identity come from the alliance logo (blue `#1256A9`, red `#ED1B24`, navy `#0B2F63`). Its structure follows globalcyberalliance.org: an audience picker ("Which resources are right for you?"), programs, a news feed, events, resources, partners and a newsletter.

| Component | Default address | Exposure |
|---|---|---|
| Public website | `http://localhost:3000` | Internet, behind nginx and TLS |
| Admin CMS | `http://127.0.0.1:3001` | Internal network or VPN only. A separate listener that can also run on a separate host |

## Quick start

```bash
npm ci                 # Node.js 20.12+ (22 LTS recommended)
cp .env.example .env   # set SESSION_SECRET, origins and the other values
npm run setup          # creates sample content and the first admin (its one-time password is printed once)
npm start              # starts both apps;  npm run start:public / start:admin start one each
npm test               # 16 end-to-end functional and security tests
```

At first sign-in the administrator **must change the one-time password** and **enrol an authenticator app (TOTP MFA)**.

If someone is locked out, run this on the server: `npm run reset-password -- --user=admin [--reset-mfa]`

## What can be managed in the CMS

* **News & Insights**: categories (News, Press Release, Advisory, Insight, Guide, Report), Markdown body, cover image, featured flag, scheduled publish date, draft/published status
* **Events**: date and time, format (in-person, online, hybrid), location, registration link
* **Programs**: icon, audience, display order
* **Resources**: external link or uploaded PDF or image, filtered by audience (individuals, businesses, organisations)
* **Partners** (with logos) and **Leadership** (with photos)
* **Site settings**: hero text, impact numbers, announcement bar, About/mission/vision, contact details, social links
* **Memberships** (administrators only): applications from the Join the Alliance form, payment-proof review (proofs are stored privately, never on the public site), approval that issues a membership number, rejection with a reason, and CSV export. Fees (student, professional, corporate), payment instructions and the QR code are set under **Site settings**.
* **Messages** from the contact form and **newsletter subscribers** (CSV export)
* **Users** with Administrator and Editor roles, plus an **audit log** of every sign-in and change

## Architecture

```
server.js                 starts the public and/or admin listener
src/config.js             environment configuration (refuses unsafe production settings)
src/db.js                 three SQLite databases: content / inbox / admin
src/content-types.js      declarative schema for every CMS collection
src/public/app.js         public website (read-only access to content)
src/admin/                CMS: app, routes, repository, users and audit
src/lib/                  crypto (scrypt, TOTP), headers, uploads, sanitising, session store
src/views/{public,admin}  EJS templates (auto-escaped)
static/                   CSS, JS, self-hosted fonts, logo, icon sprite
deploy/                   nginx example, hardened systemd unit
test/                     security regression suite
```

## Deployment checklist

1. Set `NODE_ENV=production`, a 64-character random `SESSION_SECRET`, and `https://` origins in `.env`.
2. Put nginx in front (see `deploy/nginx.conf`). Expose the CMS hostname only to VPN or office IP ranges.
3. Run as an unprivileged user with the systemd unit in `deploy/` (or use the `Dockerfile`).
4. Back up `data/` and `uploads/` every night. For a consistent online copy of each database, use `sqlite3 data/content.db ".backup ..."`.
5. Replace the sample content, impact numbers and placeholder contact details from the CMS.
6. Run `npm audit` and `npm test` on every dependency update.

See **SECURITY.md** for the full list of security controls.
