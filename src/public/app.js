'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { openRo, openRw } = require('../db');
const { securityHeaders, permissionsPolicy, sameOriginOnly, securityEvent, noStore } = require('../lib/http-security');
const { renderMarkdown, isEmail, isSafeUrl, str, fmtDate, fmtTime, icon } = require('../lib/content');
const { serveUploads } = require('../lib/uploads');
const { types } = require('../content-types');
const { membershipRoutes } = require('./membership-routes');

const AUDIENCES = {
  individuals: { title: 'For Individuals', lead: 'Protect yourself, your family and your money online.' },
  businesses: { title: 'For Businesses', lead: 'Practical, affordable security for small and medium enterprises.' },
  organizations: { title: 'For Organisations', lead: 'Collaboration, intelligence sharing and resilience for institutions.' },
};
const ARTICLE_CATEGORIES = types.articles.fields.find((f) => f.name === 'category').options;
const PAGE_SIZE = 9;

function createPublicApp() {
  const content = openRo('content'); // read-only handle: the public process cannot alter site content
  const inbox = openRw('inbox');

  const q = {
    settings: content.prepare('SELECT key, value FROM settings'),
    featured: content.prepare("SELECT * FROM articles WHERE status = 'published' AND published_at <= date('now', 'localtime') ORDER BY featured DESC, published_at DESC, id DESC LIMIT 3"),
    latest: content.prepare("SELECT * FROM articles WHERE status = 'published' AND published_at <= date('now', 'localtime') ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?"),
    latestByCat: content.prepare("SELECT * FROM articles WHERE status = 'published' AND published_at <= date('now', 'localtime') AND category = ? ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?"),
    countArticles: content.prepare("SELECT COUNT(*) AS n FROM articles WHERE status = 'published' AND published_at <= date('now', 'localtime')"),
    countArticlesByCat: content.prepare("SELECT COUNT(*) AS n FROM articles WHERE status = 'published' AND published_at <= date('now', 'localtime') AND category = ?"),
    article: content.prepare("SELECT * FROM articles WHERE slug = ? AND status = 'published' AND published_at <= date('now', 'localtime')"),
    related: content.prepare("SELECT * FROM articles WHERE status = 'published' AND published_at <= date('now', 'localtime') AND id != ? ORDER BY (category = ?) DESC, published_at DESC LIMIT 3"),
    upcoming: content.prepare("SELECT * FROM events WHERE status = 'published' AND COALESCE(NULLIF(ends_at, ''), starts_at) >= strftime('%Y-%m-%dT%H:%M', 'now', 'localtime') ORDER BY starts_at ASC LIMIT ?"),
    past: content.prepare("SELECT * FROM events WHERE status = 'published' AND COALESCE(NULLIF(ends_at, ''), starts_at) < strftime('%Y-%m-%dT%H:%M', 'now', 'localtime') ORDER BY starts_at DESC LIMIT 12"),
    event: content.prepare("SELECT * FROM events WHERE slug = ? AND status = 'published'"),
    programs: content.prepare("SELECT * FROM programs WHERE status = 'published' ORDER BY sort_order, title"),
    programsFor: content.prepare("SELECT * FROM programs WHERE status = 'published' AND audience IN (?, 'all') ORDER BY sort_order, title"),
    program: content.prepare("SELECT * FROM programs WHERE slug = ? AND status = 'published'"),
    resources: content.prepare("SELECT * FROM resources WHERE status = 'published' ORDER BY sort_order, id DESC"),
    resourcesFor: content.prepare("SELECT * FROM resources WHERE status = 'published' AND audience IN (?, 'all') ORDER BY sort_order, id DESC"),
    partners: content.prepare("SELECT * FROM partners WHERE status = 'published' ORDER BY sort_order, name"),
    team: content.prepare("SELECT * FROM team WHERE status = 'published' ORDER BY sort_order, name"),
    sitemapArticles: content.prepare("SELECT slug, updated_at FROM articles WHERE status = 'published' AND published_at <= date('now', 'localtime')"),
    sitemapEvents: content.prepare("SELECT slug, updated_at FROM events WHERE status = 'published'"),
    sitemapPrograms: content.prepare("SELECT slug, updated_at FROM programs WHERE status = 'published'"),
    insertMessage: inbox.prepare('INSERT INTO messages (name, email, organization, subject, message) VALUES (?, ?, ?, ?, ?)'),
    insertSubscriber: inbox.prepare('INSERT INTO subscribers (email) VALUES (?) ON CONFLICT(email) DO NOTHING'),
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views', 'public'));
  if (config.isProd) app.set('view cache', true);

  app.use(securityHeaders());
  app.use(permissionsPolicy);
  app.use('/static', express.static(path.join(config.root, 'static'), { index: false, dotfiles: 'deny', maxAge: config.isProd ? '7d' : 0 }));
  app.use('/uploads', serveUploads(express));
  app.use(express.urlencoded({ extended: false, limit: '20kb', parameterLimit: 20 }));
  app.use(sameOriginOnly(config.public.origin));

  // ---------- anti-automation helpers for public forms ----------
  const formKey = crypto.createHash('sha256').update('public-form:' + config.sessionSecret).digest();
  const formToken = () => { const ts = Date.now().toString(36); return `${ts}.${crypto.createHmac('sha256', formKey).update(ts).digest('base64url')}`; };
  function formTokenValid(tok) {
    const [ts, sig] = str(tok, 100).split('.');
    if (!ts || !sig) return false;
    const expected = crypto.createHmac('sha256', formKey).update(ts).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
    const age = Date.now() - parseInt(ts, 36);
    return age > 2500 && age < 2 * 60 * 60 * 1000; // filled by a human, not stale
  }
  const formLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => { securityEvent(req, 'form-rate-limited'); res.status(429).render('message', { title: 'Too many requests', text: 'Please wait a few minutes before trying again.' }); } });
  const pageLimiter = rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false });
  app.use(pageLimiter);

  // ---------- shared locals ----------
  app.use((req, res, next) => {
    const s = Object.fromEntries(q.settings.all().map((r) => [r.key, r.value]));
    res.locals.s = s;
    res.locals.path = req.path;
    res.locals.fmtDate = fmtDate;
    res.locals.fmtTime = fmtTime;
    res.locals.md = renderMarkdown;
    res.locals.icon = icon;
    res.locals.safeUrl = (u) => (u && isSafeUrl(u) ? u : '#');
    res.locals.formToken = formToken;
    res.locals.year = new Date().getFullYear();
    res.locals.socials = [['facebook', s.social_facebook], ['linkedin', s.social_linkedin], ['x', s.social_x], ['youtube', s.social_youtube]]
      .filter(([, u]) => /^https:\/\//.test(u || ''));
    res.locals.pageTitle = '';
    res.locals.metaDescription = s.tagline || '';
    res.locals.canonical = config.public.origin + req.path;
    next();
  });

  const pageNum = (v) => { const n = parseInt(str(v, 6), 10); return Number.isInteger(n) && n > 0 ? n : 1; };

  // ---------- pages ----------
  app.get('/', (req, res) => {
    const featured = q.featured.all();
    const ids = new Set(featured.map((a) => a.id));
    res.render('home', {
      featured,
      latest: q.latest.all(8, 0).filter((a) => !ids.has(a.id)).slice(0, 4),
      events: q.upcoming.all(3),
      programs: q.programs.all().slice(0, 6),
      partners: q.partners.all(),
      subscribed: req.query.subscribed === '1',
    });
  });

  app.get('/about', (req, res) => res.render('about', {
    pageTitle: 'About us', team: q.team.all(), partners: q.partners.all(),
  }));

  app.get('/for/:audience', (req, res, next) => {
    const key = req.params.audience;
    if (!Object.prototype.hasOwnProperty.call(AUDIENCES, key)) return next();
    res.render('audience', { pageTitle: AUDIENCES[key].title, audience: key, info: AUDIENCES[key],
      programs: q.programsFor.all(key), resources: q.resourcesFor.all(key) });
  });

  app.get('/programs', (req, res) => res.render('programs', { pageTitle: 'Programs', programs: q.programs.all() }));
  app.get('/programs/:slug', (req, res, next) => {
    const program = q.program.get(str(req.params.slug, 100));
    if (!program) return next();
    res.render('program', { pageTitle: program.title, metaDescription: program.summary, program, others: q.programs.all().filter((p) => p.id !== program.id).slice(0, 3) });
  });

  app.get('/news', (req, res) => {
    const category = ARTICLE_CATEGORIES.includes(req.query.category) ? req.query.category : '';
    const total = category ? q.countArticlesByCat.get(category).n : q.countArticles.get().n;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(pageNum(req.query.page), pages);
    const articles = category ? q.latestByCat.all(category, PAGE_SIZE, (page - 1) * PAGE_SIZE) : q.latest.all(PAGE_SIZE, (page - 1) * PAGE_SIZE);
    res.render('news', { pageTitle: 'News & Insights', articles, categories: ARTICLE_CATEGORIES, category, page, pages });
  });
  app.get('/news/:slug', (req, res, next) => {
    const article = q.article.get(str(req.params.slug, 100));
    if (!article) return next();
    res.render('article', { pageTitle: article.title, metaDescription: article.excerpt, article, related: q.related.all(article.id, article.category) });
  });

  app.get('/events', (req, res) => res.render('events', { pageTitle: 'Events', upcoming: q.upcoming.all(50), past: q.past.all() }));
  app.get('/events/:slug', (req, res, next) => {
    const event = q.event.get(str(req.params.slug, 100));
    if (!event) return next();
    res.render('event', { pageTitle: event.title, metaDescription: event.summary, event });
  });

  app.get('/resources', (req, res) => {
    const audience = Object.prototype.hasOwnProperty.call(AUDIENCES, req.query.audience) ? req.query.audience : '';
    res.render('resources', { pageTitle: 'Resources', resources: audience ? q.resourcesFor.all(audience) : q.resources.all(), audience, audiences: AUDIENCES });
  });

  // Membership has its own application flow; old links to the contact form are redirected.
  const TOPICS = { partnership: 'Partnership enquiry', program: 'Program enquiry', event: 'Event enquiry', media: 'Media enquiry' };
  // Form and personal pages must not be stored by shared caches.
  app.use('/contact', noStore);
  app.get('/contact', (req, res) => {
    if (req.query.topic === 'membership') return res.redirect(301, '/join');
    const topic = Object.prototype.hasOwnProperty.call(TOPICS, req.query.topic) ? TOPICS[req.query.topic] : '';
    res.render('contact', { pageTitle: 'Contact us', values: { subject: topic }, errors: {}, sent: req.query.sent === '1' });
  });
  app.post('/contact', formLimiter, (req, res) => {
    const values = {
      name: str(req.body.name, 120), email: str(req.body.email, 254), organization: str(req.body.organization, 160),
      subject: str(req.body.subject, 160), message: str(req.body.message, 5000),
    };
    // Honeypot or token failure: pretend success so bots learn nothing.
    if (str(req.body.website) || !formTokenValid(req.body.t)) return res.redirect(303, '/contact?sent=1');
    const errors = {};
    if (values.name.length < 2) errors.name = 'Please enter your name.';
    if (!isEmail(values.email)) errors.email = 'Please enter a valid email address.';
    if (values.subject.length < 3) errors.subject = 'Please add a subject.';
    if (values.message.length < 10) errors.message = 'Please write a little more (at least 10 characters).';
    if (Object.keys(errors).length) return res.status(422).render('contact', { pageTitle: 'Contact us', values, errors, sent: false });
    q.insertMessage.run(values.name.replace(/[\r\n]+/g, ' '), values.email, values.organization.replace(/[\r\n]+/g, ' '), values.subject.replace(/[\r\n]+/g, ' '), values.message);
    res.redirect(303, '/contact?sent=1');
  });

  app.post('/subscribe', formLimiter, (req, res) => {
    const email = str(req.body.email, 254).toLowerCase();
    if (!str(req.body.website) && formTokenValid(req.body.t) && isEmail(email)) q.insertSubscriber.run(email);
    if (!isEmail(email)) return res.status(422).render('message', { title: 'Invalid email', text: 'Please go back and enter a valid email address.' });
    res.redirect(303, '/?subscribed=1#newsletter');
  });

  app.use(membershipRoutes({ inbox, formLimiter, formTokenValid }));

  // ---------- machine-readable ----------
  app.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nAllow: /\nSitemap: ${config.public.origin}/sitemap.xml\n`));
  app.get('/.well-known/security.txt', (req, res) => {
    const contact = res.locals.s.contact_email || 'security@example.org';
    const exp = new Date(Date.now() + 180 * 864e5).toISOString();
    res.type('text').send(`Contact: mailto:${contact}\nExpires: ${exp}\nPreferred-Languages: en, ne\nCanonical: ${config.public.origin}/.well-known/security.txt\n`);
  });
  app.get('/sitemap.xml', (req, res) => {
    const esc = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
    const urls = ['/', '/about', '/programs', '/news', '/events', '/resources', '/contact', '/join', ...Object.keys(AUDIENCES).map((a) => `/for/${a}`)]
      .map((p) => ({ loc: p }))
      .concat(q.sitemapArticles.all().map((r) => ({ loc: `/news/${r.slug}`, lastmod: r.updated_at.slice(0, 10) })))
      .concat(q.sitemapEvents.all().map((r) => ({ loc: `/events/${r.slug}`, lastmod: r.updated_at.slice(0, 10) })))
      .concat(q.sitemapPrograms.all().map((r) => ({ loc: `/programs/${r.slug}`, lastmod: r.updated_at.slice(0, 10) })));
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(config.public.origin + u.loc)}</loc>${u.lastmod ? `<lastmod>${esc(u.lastmod)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>`);
  });
  app.get('/healthz', (req, res) => res.type('text').send('ok'));

  // ---------- errors ----------
  app.use((req, res) => res.status(404).render('message', { pageTitle: 'Page not found', title: 'Page not found', text: 'The page you are looking for does not exist or has moved.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error('[public]', err);
    res.status(status);
    if (!res.locals.s) return res.type('text').send(status === 500 ? 'Server error' : 'Request rejected');
    res.render('message', { pageTitle: 'Error', title: status === 500 ? 'Something went wrong' : 'Request rejected',
      text: status === 500 ? 'Please try again later.' : 'Your request could not be processed.' });
  });

  return app;
}

module.exports = { createPublicApp, AUDIENCES };
