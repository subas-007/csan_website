'use strict';
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');

marked.setOptions({ gfm: true, breaks: false });

const SANITIZE = {
  allowedTags: ['h2', 'h3', 'h4', 'p', 'br', 'hr', 'strong', 'em', 'del', 'blockquote', 'ul', 'ol', 'li',
    'a', 'code', 'pre', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img'],
  allowedAttributes: { a: ['href', 'title'], img: ['src', 'alt', 'title'], th: ['align'], td: ['align'] },
  allowedSchemes: ['https', 'http', 'mailto'],
  allowedSchemesByTag: { img: [] }, // images must be same-site relative paths (/uploads/...)
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => {
      const external = /^https?:\/\//i.test(attribs.href || '');
      return { tagName, attribs: external ? { ...attribs, rel: 'noopener noreferrer nofollow', target: '_blank' } : attribs };
    },
    h1: 'h2',
  },
  exclusiveFilter: (frame) => frame.tag === 'img' && !/^\/uploads\/[A-Za-z0-9._-]+$/.test(frame.attribs.src || ''),
};
SANITIZE.allowedAttributes.a.push('rel', 'target');

/** Markdown -> HTML, then strict allow-list sanitisation. Raw HTML in markdown is stripped. */
function renderMarkdown(md) {
  const html = marked.parse(String(md || ''), { async: false });
  return sanitizeHtml(html, SANITIZE);
}

function slugify(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';
}

function isSafeUrl(u, { allowRelative = true } = {}) {
  if (!u) return true;
  if (allowRelative && /^\/(?!\/)[A-Za-z0-9/_.\-?=&#%]*$/.test(u)) return true;
  try {
    const url = new URL(u);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol);
  } catch { return false; }
}

const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
function isEmail(s) { return typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s); }

/** Normalises any form value to a trimmed single string (defeats ?a=1&a=2 / a[]= parameter pollution). */
function str(v, max = 10000) {
  if (Array.isArray(v) || (v && typeof v === 'object')) return '';
  // eslint-disable-next-line no-control-regex
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

function fmtDate(iso, opts = { year: 'numeric', month: 'short', day: 'numeric' }) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  return isNaN(d) ? '' : d.toLocaleDateString('en-GB', opts);
}
function fmtTime(iso) {
  if (!iso || iso.length <= 10) return '';
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** Returns trusted SVG markup referencing the static sprite. Only [a-z] names are accepted. */
function icon(name, cls = 'icon') {
  const n = /^[a-z]{1,20}$/.test(name) ? name : 'shield';
  const c = /^[a-z0-9 -]{0,60}$/.test(cls) ? cls : 'icon';
  return `<svg class="${c}" aria-hidden="true" focusable="false"><use href="/static/img/icons.svg#${n}"></use></svg>`;
}

module.exports = { icon, renderMarkdown, slugify, isSafeUrl, isEmail, str, fmtDate, fmtTime };
