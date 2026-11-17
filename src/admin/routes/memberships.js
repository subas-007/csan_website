'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../../config');
const { openRw } = require('../../db');
const { audit } = require('../users');
const { idParam, flash, requireAdmin } = require('../guards');
const { str } = require('../../lib/content');
const { STORED_NAME } = require('../../lib/uploads');
const { TIERS, membershipNumber } = require('../../lib/membership');
const { csvCell } = require('./inbox');

const PAGE_SIZE = 25;
const STATUSES = ['pending', 'approved', 'rejected'];
const TYPES = Object.keys(TIERS);

/**
 * Membership applications are personal and financial records: administrators only (editors cannot
 * see them), kept separate from contact messages, and never deleted from this screen.
 */
module.exports = function membershipRoutes() {
  const r = express.Router();
  r.use(['/memberships', '/memberships.csv'], requireAdmin);
  const db = () => openRw('inbox');

  function filtersFrom(query) {
    const status = STATUSES.includes(query.status) ? query.status : '';
    const type = TYPES.includes(query.type) ? query.type : '';
    const where = []; const params = [];
    if (status) { where.push('status = ?'); params.push(status); }
    if (type) { where.push('membership_type = ?'); params.push(type); }
    return { status, type, where: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
  }

  r.get('/memberships', (req, res) => {
    const f = filtersFrom(req.query);
    const page = Math.max(1, parseInt(str(req.query.page, 6), 10) || 1);
    const total = db().prepare(`SELECT COUNT(*) AS n FROM memberships ${f.where}`).get(...f.params).n;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const rows = db().prepare(`SELECT id, reference, full_name, email, membership_type, fee, status, membership_number, created_at
      FROM memberships ${f.where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...f.params, PAGE_SIZE, (Math.min(page, pages) - 1) * PAGE_SIZE);
    const counts = Object.fromEntries(STATUSES.map((s) => [s, db().prepare('SELECT COUNT(*) AS n FROM memberships WHERE status = ?').get(s).n]));
    res.render('memberships', { title: 'Memberships', rows, page: Math.min(page, pages), pages, total, f, counts, types: TIERS });
  });

  r.get('/memberships.csv', (req, res) => {
    const rows = db().prepare(`SELECT reference, membership_number, status, membership_type, fee, full_name, email, phone, date_of_birth,
      address, city, organisation, designation, student_id, company_reg_no, website, payment_reference, paid_on, created_at, decided_at, decided_by
      FROM memberships ORDER BY id`).all();
    audit(req, 'memberships.export', 'memberships', '', `${rows.length} rows`);
    const headers = Object.keys(rows[0] || { reference: '' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="memberships.csv"');
    res.send([headers.join(','), ...rows.map((x) => headers.map((h) => csvCell(x[h])).join(','))].join('\r\n'));
  });

  function loadRow(req) {
    const id = idParam(req.params.id);
    return id ? db().prepare('SELECT * FROM memberships WHERE id = ?').get(id) : undefined;
  }

  r.get('/memberships/:id', (req, res, next) => {
    const row = loadRow(req);
    if (!row) return next();
    res.render('membership', { title: `Membership ${row.reference}`, row, tier: TIERS[row.membership_type] });
  });

  // Payment proofs are served only from the private folder, only to an administrator, and never inline as active content.
  r.get('/memberships/:id/proof', (req, res, next) => {
    const row = loadRow(req);
    if (!row) return next();
    if (!STORED_NAME.test(row.proof_file)) return next();
    const full = path.join(config.membershipProofDir, row.proof_file);
    if (!fs.existsSync(full)) return next();
    audit(req, 'membership.proof_view', 'memberships', row.id, row.reference);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    if (row.proof_file.endsWith('.pdf')) res.setHeader('Content-Disposition', `attachment; filename="${row.reference}-proof.pdf"`);
    res.sendFile(full);
  });

  r.post('/memberships/:id/approve', (req, res, next) => {
    const row = loadRow(req);
    if (!row) return next();
    if (row.status === 'approved') { flash(req, 'info', 'This membership has already been issued.'); return res.redirect(303, `/memberships/${row.id}`); }
    const number = membershipNumber(row.id, new Date().getFullYear());
    db().prepare(`UPDATE memberships SET status = 'approved', membership_number = ?, decision_note = '',
      decided_by = ?, decided_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`)
      .run(number, req.user.username, row.id);
    audit(req, 'membership.approve', 'memberships', row.id, `${row.reference} -> ${number}`);
    flash(req, 'ok', `Payment verified. Membership ${number} issued.`);
    res.redirect(303, `/memberships/${row.id}`);
  });

  r.post('/memberships/:id/reject', (req, res, next) => {
    const row = loadRow(req);
    if (!row) return next();
    if (row.status === 'approved') { flash(req, 'error', 'An issued membership cannot be rejected.'); return res.redirect(303, `/memberships/${row.id}`); }
    const note = str(req.body.decision_note, 500);
    if (note.length < 5) { flash(req, 'error', 'Give the applicant a reason (at least 5 characters).'); return res.redirect(303, `/memberships/${row.id}`); }
    db().prepare(`UPDATE memberships SET status = 'rejected', decision_note = ?, decided_by = ?, decided_at = datetime('now'),
      updated_at = datetime('now') WHERE id = ?`).run(note, req.user.username, row.id);
    audit(req, 'membership.reject', 'memberships', row.id, row.reference);
    flash(req, 'ok', 'Application rejected. The applicant can upload a corrected proof.');
    res.redirect(303, `/memberships/${row.id}`);
  });

  return r;
};
