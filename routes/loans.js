/**
 * routes/loans.js
 * ---------------
 * Loans (mortgage, car loan, consumer credit …) – mounted under /api/loans.
 * All routes require login and only ever touch the user's own loans.
 *
 *   GET    /api/loans                    all loans with key figures + totals
 *   POST   /api/loans                    create a loan
 *   POST   /api/loans/preview            calculate a loan without saving it (form preview)
 *   GET    /api/loans/:id                one loan with key figures, extra repayments and schedule
 *   PUT    /api/loans/:id                change a loan
 *   DELETE /api/loans/:id                delete a loan and its extra repayments
 *   GET    /api/loans/:id/schedule       repayment schedule only
 *   POST   /api/loans/:id/extra-payments           record an extra repayment { date, amount_cents }
 *   DELETE /api/loans/:id/extra-payments/:paymentId
 *
 * The calculation itself lives in services/loanCalc.js. Amounts are cents.
 */
const express = require('express');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const {
  cleanString,
  hasLengthBetween,
  isValidIsoDate,
  isNotInFuture,
  isValidCents,
  parseId,
  todayIso,
  hasErrors,
  sendValidationErrors,
} = require('../middleware/validate');
const {
  firstMonthInterest, schedule, summarise, remainingAt,
} = require('../services/loanCalc');

const router = express.Router();
router.use(requireAuth);

const LOAN_TYPES = ['annuity', 'fixed_principal'];
const MAX_TERM_MONTHS = 600; // 50 years
const MAX_RATE_PCT = 30;
const notFound = (res) => res.status(404).json({ error: 'Loan not found' });

// ---------- Loading ----------

/** The user's loans with their extra repayments (and names of linked asset / account) */
async function loadLoans(userId, loanId = null) {
  const [loanResult, extraResult] = await Promise.all([
    db.execute({
      sql: `SELECT l.id, l.name, l.lender, l.principal_cents, l.interest_rate_pct, l.start_date,
                   l.term_months, l.monthly_payment_cents, l.loan_type,
                   l.linked_asset_id, a.name AS linked_asset_name,
                   l.payment_account_id, acc.name AS payment_account_name
              FROM loans l
              LEFT JOIN assets a ON a.id = l.linked_asset_id AND a.user_id = l.user_id
              LEFT JOIN accounts acc ON acc.id = l.payment_account_id AND acc.user_id = l.user_id
             WHERE l.user_id = ? AND (? IS NULL OR l.id = ?)
             ORDER BY l.start_date, l.name COLLATE NOCASE`,
      args: [userId, loanId, loanId],
    }),
    db.execute({
      sql: `SELECT e.id, e.loan_id, e.date, e.amount_cents
              FROM loan_extra_payments e
              JOIN loans l ON l.id = e.loan_id
             WHERE l.user_id = ? AND (? IS NULL OR l.id = ?)
             ORDER BY e.date, e.id`,
      args: [userId, loanId, loanId],
    }),
  ]);

  const extrasByLoan = new Map();
  for (const row of extraResult.rows) {
    const id = Number(row.loan_id);
    if (!extrasByLoan.has(id)) extrasByLoan.set(id, []);
    extrasByLoan.get(id).push({ id: Number(row.id), date: row.date, amount_cents: Number(row.amount_cents) });
  }

  return loanResult.rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    lender: row.lender,
    principal_cents: Number(row.principal_cents),
    interest_rate_pct: Number(row.interest_rate_pct),
    start_date: row.start_date,
    term_months: Number(row.term_months),
    monthly_payment_cents: row.monthly_payment_cents === null ? null : Number(row.monthly_payment_cents),
    loan_type: row.loan_type,
    linked_asset_id: row.linked_asset_id === null || row.linked_asset_name === null ? null : Number(row.linked_asset_id),
    linked_asset_name: row.linked_asset_name,
    payment_account_id: row.payment_account_id === null || row.payment_account_name === null
      ? null : Number(row.payment_account_id),
    payment_account_name: row.payment_account_name,
    extra_payments: extrasByLoan.get(Number(row.id)) ?? [],
  }));
}

/** One loan with key figures (and optionally its schedule), or null */
async function findLoan(userId, loanId, withSchedule = false) {
  const [loan] = await loadLoans(userId, loanId);
  if (!loan) return null;
  const result = { ...loan, summary: summarise(loan, loan.extra_payments, todayIso()) };
  if (withSchedule) result.schedule = schedule(loan, loan.extra_payments);
  return result;
}

// ---------- Validation ----------

/** Positive id from a JSON number or string, otherwise null */
function optionalId(value) {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'number' || typeof value === 'string' ? parseId(value) ?? NaN : NaN;
}

/**
 * Validates the fields of POST, PUT and the preview.
 * @param {object} body
 * @param {number} userId
 * @param {object|null} current the existing loan when editing
 * @param {boolean} checkLinks false for the preview (no database lookups needed)
 */
async function validateLoan(body, userId, current = null, checkLinks = true) {
  const values = {
    name: cleanString(body.name),
    lender: cleanString(body.lender) || null,
    principal_cents: body.principal_cents,
    interest_rate_pct: typeof body.interest_rate_pct === 'number' ? body.interest_rate_pct : NaN,
    start_date: body.start_date,
    term_months: body.term_months,
    loan_type: body.loan_type ?? 'annuity',
    monthly_payment_cents: body.monthly_payment_cents === undefined || body.monthly_payment_cents === ''
      ? null : body.monthly_payment_cents,
    linked_asset_id: optionalId(body.linked_asset_id),
    payment_account_id: optionalId(body.payment_account_id),
  };
  const errors = {};

  if (checkLinks && !hasLengthBetween(values.name, 1, 60)) errors.name = 'Please enter a name (max. 60 characters).';
  if (values.lender && values.lender.length > 60) errors.lender = 'The lender can have at most 60 characters.';
  if (!isValidCents(values.principal_cents) || values.principal_cents <= 0) {
    errors.principal_cents = 'Please enter a loan amount greater than 0.';
  }
  if (!Number.isFinite(values.interest_rate_pct) || values.interest_rate_pct < 0
      || values.interest_rate_pct > MAX_RATE_PCT) {
    errors.interest_rate_pct = `Please enter an interest rate between 0 and ${MAX_RATE_PCT} %.`;
  }
  if (!isValidIsoDate(values.start_date)) errors.start_date = 'Please enter a valid date.';
  if (!Number.isInteger(values.term_months) || values.term_months < 1 || values.term_months > MAX_TERM_MONTHS) {
    errors.term_months = `Please enter a term between 1 and ${MAX_TERM_MONTHS} months (50 years).`;
  }
  if (!LOAN_TYPES.includes(values.loan_type)) errors.loan_type = 'Please choose the type of loan.';

  // An own monthly payment only makes sense for annuity loans, and it must be
  // higher than the interest of the first month – otherwise the debt never shrinks.
  if (values.monthly_payment_cents !== null) {
    if (values.loan_type !== 'annuity') {
      values.monthly_payment_cents = null;
    } else if (!isValidCents(values.monthly_payment_cents) || values.monthly_payment_cents <= 0) {
      errors.monthly_payment_cents = 'Please enter a monthly payment greater than 0, or leave it empty.';
    } else if (!errors.principal_cents && !errors.interest_rate_pct
        && values.monthly_payment_cents <= firstMonthInterest(values)) {
      errors.monthly_payment_cents = 'The payment must be higher than the monthly interest ('
        + (firstMonthInterest(values) / 100).toFixed(2) + ' €), otherwise the loan is never repaid.';
    }
  }

  // Extra repayments recorded so far must still lie after the payout
  if (current?.extra_payments.length && !errors.start_date
      && values.start_date >= current.extra_payments[0].date) {
    errors.start_date = 'The start date must be before the first extra repayment ('
      + current.extra_payments[0].date + ').';
  }

  if (checkLinks) {
    if (Number.isNaN(values.linked_asset_id)) errors.linked_asset_id = 'Please choose one of your assets.';
    else if (values.linked_asset_id) {
      const { rows } = await db.execute({
        sql: 'SELECT id FROM assets WHERE id = ? AND user_id = ?',
        args: [values.linked_asset_id, userId],
      });
      if (rows.length === 0) errors.linked_asset_id = 'Please choose one of your assets.';
    }
    if (Number.isNaN(values.payment_account_id)) errors.payment_account_id = 'Please choose one of your accounts.';
    else if (values.payment_account_id) {
      const { rows } = await db.execute({
        sql: 'SELECT id FROM accounts WHERE id = ? AND user_id = ? AND (archived = 0 OR id IS ?)',
        args: [values.payment_account_id, userId, current?.payment_account_id ?? null],
      });
      if (rows.length === 0) errors.payment_account_id = 'Please choose one of your active accounts.';
    }
    // Unique name per user
    if (!errors.name) {
      const { rows } = await db.execute({
        sql: 'SELECT id FROM loans WHERE user_id = ? AND name = ? COLLATE NOCASE AND id IS NOT ?',
        args: [userId, values.name, current?.id ?? null],
      });
      if (rows.length > 0) errors.name = 'You already have a loan with this name.';
    }
  }
  return { values, errors };
}

// ---------- Routes ----------

router.get('/', async (req, res, next) => {
  try {
    const today = todayIso();
    const loans = (await loadLoans(req.userId)).map((loan) => ({
      ...loan, summary: summarise(loan, loan.extra_payments, today),
    }));
    const active = loans.filter((loan) => loan.summary.is_active);
    res.json({
      today,
      total_remaining_cents: loans.reduce((sum, loan) => sum + loan.summary.remaining_cents, 0),
      total_monthly_cents: active.reduce((sum, loan) => sum + loan.summary.monthly_payment_cents, 0),
      total_interest_remaining_cents: loans.reduce((sum, loan) => sum + loan.summary.interest_remaining_cents, 0),
      active_count: active.length,
      loans,
    });
  } catch (err) {
    next(err);
  }
});

// Calculates a loan from the form's values without saving it (live preview).
router.post('/preview', async (req, res, next) => {
  try {
    const { values, errors } = await validateLoan(req.body || {}, req.userId, null, false);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);
    res.json(summarise(values, [], todayIso()));
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { values, errors } = await validateLoan(req.body || {}, req.userId);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);
    const result = await db.execute({
      sql: `INSERT INTO loans (user_id, name, lender, principal_cents, interest_rate_pct, start_date,
                               term_months, monthly_payment_cents, loan_type, linked_asset_id, payment_account_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [req.userId, values.name, values.lender, values.principal_cents, values.interest_rate_pct,
        values.start_date, values.term_months, values.monthly_payment_cents, values.loan_type,
        values.linked_asset_id, values.payment_account_id],
    });
    res.status(201).json(await findLoan(req.userId, Number(result.lastInsertRowid)));
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const loan = id ? await findLoan(req.userId, id, true) : null;
    if (!loan) return notFound(res);
    res.json(loan);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/schedule', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const loan = id ? await findLoan(req.userId, id, true) : null;
    if (!loan) return notFound(res);
    res.json(loan.schedule);
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const current = id ? await findLoan(req.userId, id) : null;
    if (!current) return notFound(res);
    const { values, errors } = await validateLoan(req.body || {}, req.userId, current);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);
    await db.execute({
      sql: `UPDATE loans
               SET name = ?, lender = ?, principal_cents = ?, interest_rate_pct = ?, start_date = ?,
                   term_months = ?, monthly_payment_cents = ?, loan_type = ?, linked_asset_id = ?,
                   payment_account_id = ?
             WHERE id = ? AND user_id = ?`,
      args: [values.name, values.lender, values.principal_cents, values.interest_rate_pct,
        values.start_date, values.term_months, values.monthly_payment_cents, values.loan_type,
        values.linked_asset_id, values.payment_account_id, id, req.userId],
    });
    res.json(await findLoan(req.userId, id));
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id || !(await findLoan(req.userId, id))) return notFound(res);
    // Explicit statements instead of ON DELETE CASCADE (foreign keys are per connection)
    await db.batch([
      { sql: 'DELETE FROM loan_extra_payments WHERE loan_id = ?', args: [id] },
      { sql: 'DELETE FROM loans WHERE id = ? AND user_id = ?', args: [id, req.userId] },
    ], 'write');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// Extra repayment: after the payout, not in the future, at most the debt left at that date.
router.post('/:id/extra-payments', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const loan = id ? await findLoan(req.userId, id, true) : null;
    if (!loan) return notFound(res);

    const body = req.body || {};
    const errors = {};
    if (!isValidIsoDate(body.date)) errors.date = 'Please enter a valid date.';
    else if (body.date <= loan.start_date) errors.date = 'The date must be after the payout (' + loan.start_date + ').';
    else if (!isNotInFuture(body.date)) errors.date = 'Extra repayments can only be recorded once they are made.';
    if (!isValidCents(body.amount_cents) || body.amount_cents <= 0) {
      errors.amount_cents = 'Please enter an amount greater than 0.';
    } else if (!errors.date) {
      const left = remainingAt(loan, loan.schedule, body.date);
      if (left === 0) errors.date = 'The loan is already repaid at this date.';
      else if (body.amount_cents > left) {
        errors.amount_cents = 'The amount is higher than the remaining debt at this date ('
          + (left / 100).toFixed(2) + ' €).';
      }
    }
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    await db.execute({
      sql: 'INSERT INTO loan_extra_payments (loan_id, date, amount_cents) VALUES (?, ?, ?)',
      args: [id, body.date, body.amount_cents],
    });
    res.status(201).json(await findLoan(req.userId, id));
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/extra-payments/:paymentId', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const paymentId = parseId(req.params.paymentId);
    const loan = id ? await findLoan(req.userId, id) : null;
    if (!loan || !paymentId || !loan.extra_payments.some((payment) => payment.id === paymentId)) {
      return res.status(404).json({ error: 'Extra repayment not found' });
    }
    await db.execute({
      sql: 'DELETE FROM loan_extra_payments WHERE id = ? AND loan_id = ?',
      args: [paymentId, id],
    });
    res.json(await findLoan(req.userId, id));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
