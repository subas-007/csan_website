'use strict';
/**
 * Membership rules shared by the public application form, the status page and the admin review.
 * Fees are configurable in Site settings; the defaults below apply until an administrator changes them.
 */
const { str, isEmail, isSafeUrl } = require('./content');

const TIERS = {
  student: {
    label: 'Student', feeKey: 'fee_student', fee: 500,
    description: 'For full-time students at a recognised school, college or university.',
    requires: { organisation: 'Institution name', student_id: 'Student ID' },
  },
  professional: {
    label: 'Professional', feeKey: 'fee_professional', fee: 2500,
    description: 'For individuals working in cyber security, IT, risk, compliance, law enforcement or policy.',
    requires: { designation: 'Job title' },
  },
  corporate: {
    label: 'Corporate', feeKey: 'fee_corporate', fee: 25000,
    description: 'For companies, banks, telecoms and other organisations. One membership per organisation.',
    requires: { organisation: 'Company name', designation: 'Your job title', company_reg_no: 'Company registration number' },
  },
};

const DEFAULT_FEES = Object.fromEntries(Object.entries(TIERS).map(([k, t]) => [k, t.fee]));
const MAX_FEE = 10000000;

/** Returns the current fee per tier, falling back to the defaults when a setting is missing or invalid. */
function feesFrom(settings = {}) {
  const out = {};
  for (const [key, t] of Object.entries(TIERS)) {
    const n = parseInt(settings[t.feeKey], 10);
    out[key] = Number.isFinite(n) && n >= 0 && n <= MAX_FEE ? n : t.fee;
  }
  return out;
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s)) && new Date(s) <= new Date(Date.now() + 864e5);

/**
 * Validates a membership application (text fields only; the payment proof is checked separately).
 * Returns the cleaned data, the errors keyed by field name, and the fee snapshot for the chosen tier.
 */
function validateApplication(body, fees) {
  const data = {}; const errors = {};
  const type = Object.prototype.hasOwnProperty.call(TIERS, body.membership_type) ? body.membership_type : '';
  if (!type) errors.membership_type = 'Choose a membership type.';
  data.membership_type = type;

  data.full_name = str(body.full_name, 120);
  if (data.full_name.length < 2) errors.full_name = 'Please enter your full name.';
  data.email = str(body.email, 254);
  if (!isEmail(data.email)) errors.email = 'Please enter a valid email address.';
  data.phone = str(body.phone, 20);
  if (!/^\+?[0-9 ()-]{7,20}$/.test(data.phone)) errors.phone = 'Please enter a valid phone number.';
  data.date_of_birth = str(body.date_of_birth, 10);
  if (!isDate(data.date_of_birth)) errors.date_of_birth = 'Enter a valid date of birth.';
  data.address = str(body.address, 250);
  if (data.address.length < 5) errors.address = 'Please enter your full address.';
  data.city = str(body.city, 80);
  if (data.city.length < 2) errors.city = 'Please enter your city or district.';

  data.organisation = str(body.organisation, 160);
  data.designation = str(body.designation, 120);
  data.student_id = str(body.student_id, 60);
  data.company_reg_no = str(body.company_reg_no, 60);
  data.website = str(body.website, 300);
  if (data.website && !isSafeUrl(data.website, { allowRelative: false })) errors.website = 'Enter a valid link starting with https://.';
  data.interests = str(body.interests, 500);
  data.motivation = str(body.motivation, 1000);

  data.payment_reference = str(body.payment_reference, 100);
  if (data.payment_reference.length < 3) errors.payment_reference = 'Enter the transaction or reference ID from your payment.';
  data.paid_on = str(body.paid_on, 10);
  if (!isDate(data.paid_on)) errors.paid_on = 'Enter the date you made the payment.';

  if (body.declaration !== 'on') errors.declaration = 'You must accept the declaration to apply.';

  if (type) {
    for (const [field, label] of Object.entries(TIERS[type].requires)) {
      if (!data[field]) errors[field] = `${label} is required for ${TIERS[type].label.toLowerCase()} membership.`;
    }
    data.fee = fees[type];
  }
  return { data, errors };
}

/** Membership number issued on approval, e.g. CSAN-2026-00042. Assigned once and never reused. */
const membershipNumber = (id, year) => `CSAN-${year}-${String(id).padStart(5, '0')}`;

module.exports = { TIERS, DEFAULT_FEES, feesFrom, validateApplication, membershipNumber };
