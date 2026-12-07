'use strict';
const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { upload, savePrivateUpload, removePrivateUpload } = require('../lib/uploads');
const { str } = require('../lib/content');
const { noStore } = require('../lib/http-security');
const { TIERS, feesFrom, validateApplication } = require('../lib/membership');

const REFERENCE_RE = /^CSAN-[A-F0-9]{8}$/;
const newReference = () => 'CSAN-' + crypto.randomBytes(4).toString('hex').toUpperCase();

/**
 * Public membership flow: apply (with payment proof) -> confirmation -> status lookup.
 * A membership is never issued here; administrators verify the payment proof in the CMS first.
 */
function membershipRoutes({ inbox, formLimiter, formTokenValid }) {
  const r = express.Router();
  r.use('/join', noStore); // applicant data and form tokens

  const insert = inbox.prepare(`INSERT INTO memberships (reference, membership_type, fee, full_name, email, phone, date_of_birth,
    address, city, organisation, designation, student_id, company_reg_no, website, interests, motivation,
    payment_reference, paid_on, proof_file)
    VALUES (@reference, @membership_type, @fee, @full_name, @email, @phone, @date_of_birth, @address, @city, @organisation,
    @designation, @student_id, @company_reg_no, @website, @interests, @motivation, @payment_reference, @paid_on, @proof_file)`);
  const findByReference = inbox.prepare('SELECT * FROM memberships WHERE reference = ?');
  const replaceProof = inbox.prepare("UPDATE memberships SET proof_file = ?, status = 'pending', decision_note = '', updated_at = datetime('now') WHERE id = ? AND status = 'rejected'");

  // Lookups are guessable-input endpoints, so they get a tighter limit than the general form limiter.
  const lookupLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).render('message', { title: 'Too many requests', text: 'Please wait a few minutes before trying again.' }) });

  // Multipart parsing for the proof upload. Errors are shown on the form rather than as a server error.
  const proofUpload = (req, res, next) => upload.single('proof')(req, res, (err) => {
    if (err) req.uploadError = err.code === 'LIMIT_FILE_SIZE'
      ? `The file is too large (maximum ${Math.round(config.uploadMaxBytes / 1048576)} MB).`
      : 'The file could not be uploaded.';
    next();
  });

  r.get('/join', (req, res) => {
    res.render('join', { pageTitle: 'Join the Alliance', metaDescription: 'Become a member of Cyber Security Alliance Nepal.',
      tiers: TIERS, fees: feesFrom(res.locals.s), values: {}, errors: {}, t: res.locals.formToken() });
  });

  r.post('/join', formLimiter, proofUpload, (req, res) => {
    const body = req.body || {};
    const fees = feesFrom(res.locals.s);
    const { data, errors } = validateApplication(body, fees);
    if (req.uploadError) errors.proof = req.uploadError;
    else if (!req.file) errors.proof = 'Please upload your payment proof (a photo or PDF of the receipt).';

    // Honeypot or stale/forged form token: pretend success so bots learn nothing.
    if (str(body.fax) || !formTokenValid(body.t)) return res.redirect(303, '/join/received');

    if (Object.keys(errors).length) {
      return res.status(422).render('join', { pageTitle: 'Join the Alliance', metaDescription: 'Become a member of Cyber Security Alliance Nepal.',
        tiers: TIERS, fees, values: data, errors, t: res.locals.formToken() });
    }
    let proofFile;
    try {
      proofFile = savePrivateUpload(req.file);
    } catch (e) {
      return res.status(422).render('join', { pageTitle: 'Join the Alliance', metaDescription: 'Become a member of Cyber Security Alliance Nepal.',
        tiers: TIERS, fees, values: data, errors: { proof: e.userFacing ? e.message : 'The file could not be saved. Please try again.' }, t: res.locals.formToken() });
    }
    const reference = newReference();
    insert.run({ ...data, reference, fee: fees[data.membership_type], proof_file: proofFile });
    res.redirect(303, `/join/received?ref=${reference}`);
  });

  r.get('/join/received', (req, res) => {
    const ref = REFERENCE_RE.test(req.query.ref || '') ? req.query.ref : '';
    res.render('join-received', { pageTitle: 'Application received', ref });
  });

  r.get('/join/status', (req, res) => {
    res.render('join-status', { pageTitle: 'Membership status', result: null, values: {}, notice: '', t: res.locals.formToken() });
  });

  // Returns the application only when both the reference and the email match (no account enumeration).
  function lookup(reference, email) {
    if (!REFERENCE_RE.test(reference)) return null;
    const row = findByReference.get(reference);
    if (!row || row.email.toLowerCase() !== email.toLowerCase()) return null;
    return row;
  }

  r.post('/join/status', lookupLimiter, (req, res) => {
    const reference = str(req.body.reference, 20).toUpperCase();
    const email = str(req.body.email, 254);
    const row = lookup(reference, email);
    res.render('join-status', { pageTitle: 'Membership status', values: { reference, email }, notice: '', t: res.locals.formToken(),
      result: row ? { row, tier: TIERS[row.membership_type] } : { notFound: true } });  });

  // Rejected applicants may replace their proof; the application goes back to the review queue.
  r.post('/join/proof', formLimiter, proofUpload, (req, res) => {
    const reference = str(req.body.reference, 20).toUpperCase();
    const email = str(req.body.email, 254);
    const row = lookup(reference, email);
    const render = (status, notice) => res.status(status).render('join-status', {
      pageTitle: 'Membership status', values: { reference, email }, t: res.locals.formToken(), notice,
      result: row ? { row: findByReference.get(reference), tier: TIERS[row.membership_type] } : { notFound: true },
    });
    if (!row || str(req.body.fax) || !formTokenValid(req.body.t)) return render(200, '');
    if (row.status !== 'rejected') return render(422, 'This application does not need a new proof of payment.');
    if (req.uploadError || !req.file) return render(422, req.uploadError || 'Please choose a file to upload.');
    let name;
    try {
      name = savePrivateUpload(req.file);
    } catch (e) {
      return render(422, e.userFacing ? e.message : 'The file could not be saved.');
    }
    replaceProof.run(name, row.id);
    removePrivateUpload(row.proof_file);
    render(200, 'Thank you. Your new payment proof has been submitted for review.');
  });

  return r;
}

module.exports = { membershipRoutes, REFERENCE_RE };
