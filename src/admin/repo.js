'use strict';
const { openRw } = require('../db');
const { types, settingsGroups } = require('../content-types');
const { slugify, isSafeUrl, isEmail, str } = require('../lib/content');
const { saveUpload, removeUpload } = require('../lib/uploads');

const db = () => openRw('content');
const PAGE_SIZE = 20;

function def(typeName) {
  if (!Object.prototype.hasOwnProperty.call(types, typeName)) return null;
  return types[typeName];
}
function columns(t) { return t.fields.map((f) => f.name).concat(t.slugFrom ? ['slug'] : []); }

function list(typeName, { q = '', status = '', page = 1 } = {}) {
  const t = def(typeName);
  const where = []; const params = [];
  if (q) {
    where.push('(' + t.searchColumns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ') + ')');
    const like = '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    t.searchColumns.forEach(() => params.push(like));
  }
  if (status === 'draft' || status === 'published') { where.push('status = ?'); params.push(status); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db().prepare(`SELECT COUNT(*) AS n FROM ${typeName} ${w}`).get(...params).n;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const p = Math.min(Math.max(1, page | 0), pages);
  const rows = db().prepare(`SELECT * FROM ${typeName} ${w} ORDER BY ${t.orderBy} LIMIT ? OFFSET ?`)
    .all(...params, PAGE_SIZE, (p - 1) * PAGE_SIZE);
  return { rows, total, page: p, pages };
}

function get(typeName, id) {
  return db().prepare(`SELECT * FROM ${typeName} WHERE id = ?`).get(id) || null;
}

function uniqueSlug(typeName, base, excludeId = 0) {
  let slug = slugify(base); let n = 2;
  const stmt = db().prepare(`SELECT 1 FROM ${typeName} WHERE slug = ? AND id != ?`);
  while (stmt.get(slug, excludeId)) slug = `${slugify(base).slice(0, 74)}-${n++}`;
  return slug;
}

/** Validates a submitted form against a field list. Uploads are only persisted if validation passes. */
function validateFields(fields, body, files = [], existing = {}) {
  const data = {}; const errors = {}; const pendingUploads = []; const toRemove = [];
  const fileByField = new Map((files || []).map((f) => [f.fieldname, f]));
  for (const f of fields) {
    const raw = body[f.name];
    let v;
    switch (f.type) {
      case 'checkbox': v = raw === 'on' || raw === '1' ? 1 : 0; break;
      case 'number': {
        const s = str(raw, 12);
        v = s === '' ? (f.default ?? 0) : Number(s);
        if (!Number.isInteger(v) || v < (f.min ?? -1e9) || v > (f.max ?? 1e9)) errors[f.name] = `Enter a whole number between ${f.min} and ${f.max}.`;
        break;
      }
      case 'select':
        v = str(raw, 60);
        if (!f.options.includes(v)) { if (f.required || v) errors[f.name] = 'Choose a valid option.'; v = f.options.includes(f.default) ? f.default : ''; }
        break;
      case 'date':
        v = str(raw, 10);
        if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(new Date(v)))) errors[f.name] = 'Enter a valid date.';
        break;
      case 'datetime':
        v = str(raw, 16);
        if (v && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) || isNaN(new Date(v)))) errors[f.name] = 'Enter a valid date and time.';
        break;
      case 'url':
        v = str(raw, f.max || 500);
        if (v && !isSafeUrl(v)) errors[f.name] = 'Enter a valid https:// link or a site-relative path.';
        break;
      case 'email':
        v = str(raw, f.max || 254);
        if (v && !isEmail(v)) errors[f.name] = 'Enter a valid email address.';
        break;
      case 'image': case 'file': {
        v = existing[f.name] || '';
        const up = fileByField.get(f.name);
        if (body[`remove_${f.name}`] === 'on' && v) { toRemove.push(v); v = ''; }
        if (up && up.size > 0) pendingUploads.push({ field: f, file: up });
        break;
      }
      default: { // text, textarea, markdown
        const s = typeof raw === 'string' ? raw : '';
        if (f.max && s.length > f.max) errors[f.name] = `Must be ${f.max} characters or fewer.`;
        v = str(s, f.max || 10000);
        if (f.type === 'text') v = v.replace(/[\r\n]+/g, ' ');
      }
    }
    if (f.required && (v === '' || v == null) && !errors[f.name]) errors[f.name] = 'This field is required.';
    data[f.name] = v;
  }
  if (!Object.keys(errors).length) {
    for (const { field, file } of pendingUploads) {
      try {
        if (data[field.name]) toRemove.push(data[field.name]);
        data[field.name] = saveUpload(file, field.type === 'file' ? ['image', 'document'] : ['image']);
      } catch (e) {
        errors[field.name] = e.userFacing ? e.message : 'Upload failed.';
      }
    }
  }
  return { data, errors, toRemove };
}

function validate(typeName, body, files, existing = {}) {
  const t = def(typeName);
  const result = validateFields(t.fields, body, files, existing);
  const d = result.data;
  if (typeName === 'events' && d.ends_at && d.starts_at && d.ends_at < d.starts_at) result.errors.ends_at = 'End must be after the start.';
  if (typeName === 'resources' && !d.url && !d.file && !Object.keys(result.errors).length) result.errors.url = 'Provide a link or upload a file.';
  return result;
}

function create(typeName, data) {
  const t = def(typeName);
  const row = { ...data };
  if (t.slugFrom) row.slug = uniqueSlug(typeName, row[t.slugFrom]);
  const cols = columns(t).filter((c) => c in row);
  const info = db().prepare(`INSERT INTO ${typeName} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c]));
  return Number(info.lastInsertRowid);
}

function update(typeName, id, data, { regenerateSlug = false } = {}) {
  const t = def(typeName);
  const row = { ...data };
  if (t.slugFrom && regenerateSlug) row.slug = uniqueSlug(typeName, row[t.slugFrom], id);
  const cols = columns(t).filter((c) => c in row);
  db().prepare(`UPDATE ${typeName} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .run(...cols.map((c) => row[c]), id);
}

function remove(typeName, id) {
  const t = def(typeName);
  const existing = get(typeName, id);
  if (!existing) return false;
  db().prepare(`DELETE FROM ${typeName} WHERE id = ?`).run(id);
  t.fields.filter((f) => f.type === 'image' || f.type === 'file').forEach((f) => removeUpload(existing[f.name]));
  return true;
}

function counts() {
  const out = {};
  for (const name of Object.keys(types)) {
    out[name] = db().prepare(`SELECT COUNT(*) AS total, SUM(status = 'published') AS published FROM ${name}`).get();
  }
  return out;
}

// ---- settings ----
const settingFields = settingsGroups.flatMap((g) => g.fields);
function getSettings() {
  const map = Object.fromEntries(settingFields.map((f) => [f.name, f.default ?? '']));
  for (const r of db().prepare('SELECT key, value FROM settings').all()) if (r.key in map) map[r.key] = r.value;
  return map;
}
function saveSettings(data) {
  const stmt = db().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db().transaction(() => { for (const f of settingFields) if (f.name in data) stmt.run(f.name, String(data[f.name])); })();
}

module.exports = {
  def, list, get, validate, validateFields, create, update, remove, counts, getSettings, saveSettings, settingFields, removeUpload,
};
