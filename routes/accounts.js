/**
 * routes/accounts.js
 * ------------------
 * Bank accounts of the logged-in user – mounted under /api/accounts.
 * All routes require login, and every query is limited to the user's own
 * accounts (WHERE user_id = ?). Someone else's account answers 404.
 *
 *   GET    /api/accounts                  list incl. current balance
 *          ?include_archived=true         also archived accounts
 *   GET    /api/accounts/types            account types for the form
 *   POST   /api/accounts                  create an account
 *   PUT    /api/accounts/:id              update name, type, bank, opening balance …
 *   PATCH  /api/accounts/:id              archive / restore { archived: true|false }
 *   DELETE /api/accounts/:id              delete – only without transactions (else 409)
 *
 * Amounts are sent and returned in cents (opening_balance_cents, balance_cents).
 */
const express = require('express');
const db = require('../db/connection');
const { ACCOUNT_TYPES } = require('../config/constants');
const { requireAuth } = require('../middleware/auth');
const { getBalances } = require('../services/balances');
const {
  cleanString,
  hasLengthBetween,
  parseId,
  isValidIsoDate,
  isNotInFuture,
  isValidCents,
  hasErrors,
  sendValidationErrors,
} = require('../middleware/validate');

const router = express.Router();
router.use(requireAuth);

const allowedTypes = new Set(ACCOUNT_TYPES.map((t) => t.value));

// Columns returned to the browser, plus the number of transactions that use
// the account (needed to decide between "delete" and "archive").
const SELECT_ACCOUNTS = `
  SELECT a.id, a.name, a.type, a.bank_name, a.iban_last4,
         a.opening_balance_cents, a.opening_date, a.currency, a.archived,
         (SELECT COUNT(*) FROM transactions t
           WHERE t.account_id = a.id OR t.target_account_id = a.id) AS transaction_count
    FROM accounts a`;

/** Database row (+ balance) -> object sent to the browser */
function toAccount(row, balances) {
  const id = Number(row.id);
  return {
    id,
    name: row.name,
    type: row.type,
    bank_name: row.bank_name,
    iban_last4: row.iban_last4,
    opening_balance_cents: Number(row.opening_balance_cents),
    opening_date: row.opening_date,
    currency: row.currency,
    archived: Boolean(row.archived),
    transaction_count: Number(row.transaction_count),
    balance_cents: balances.get(id) ?? Number(row.opening_balance_cents),
  };
}

/** Loads one account of the user with balance, or null */
async function findAccount(userId, accountId) {
  const { rows } = await db.execute({
    sql: `${SELECT_ACCOUNTS} WHERE a.id = ? AND a.user_id = ?`,
    args: [accountId, userId],
  });
  if (rows.length === 0) return null;
  return toAccount(rows[0], await getBalances(userId));
}

/**
 * Validates the fields of POST and PUT.
 * @returns {{ values: object, errors: object }}
 */
async function validateAccount(body, userId, ownId = null) {
  const values = {
    name: cleanString(body.name),
    type: body.type,
    bank_name: cleanString(body.bank_name) || null,
    iban_last4: cleanString(body.iban_last4) || null,
    opening_balance_cents: body.opening_balance_cents,
    opening_date: body.opening_date,
  };

  const errors = {};
  if (!hasLengthBetween(values.name, 1, 50)) {
    errors.name = 'Please enter a name (max. 50 characters).';
  }
  if (!allowedTypes.has(values.type)) {
    errors.type = 'Please choose an account type.';
  }
  if (values.bank_name && values.bank_name.length > 60) {
    errors.bank_name = 'The bank name can have at most 60 characters.';
  }
  if (values.iban_last4 && !/^\d{4}$/.test(values.iban_last4)) {
    errors.iban_last4 = 'Please enter exactly 4 digits.';
  }
  if (!isValidCents(values.opening_balance_cents)) {
    errors.opening_balance_cents = 'Please enter a valid amount.';
  }
  if (!isValidIsoDate(values.opening_date)) {
    errors.opening_date = 'Please enter a valid date.';
  } else if (!isNotInFuture(values.opening_date)) {
    errors.opening_date = 'The date cannot be in the future.';
  }

  // Unique name per user (ignoring case), so accounts can be told apart in lists
  if (!errors.name) {
    const { rows } = await db.execute({
      sql: `SELECT id FROM accounts
             WHERE user_id = ? AND name = ? COLLATE NOCASE AND id IS NOT ?`,
      args: [userId, values.name, ownId],
    });
    if (rows.length > 0) errors.name = 'You already have an account with this name.';
  }
  return { values, errors };
}

// ---------- GET /types ----------
router.get('/types', (req, res) => {
  res.json(ACCOUNT_TYPES);
});

// ---------- GET / ----------
router.get('/', async (req, res, next) => {
  try {
    const includeArchived = req.query.include_archived === 'true';
    const { rows } = await db.execute({
      sql: `${SELECT_ACCOUNTS}
             WHERE a.user_id = ? AND (? OR a.archived = 0)
             ORDER BY a.archived, a.name COLLATE NOCASE`,
      args: [req.userId, includeArchived ? 1 : 0],
    });
    const balances = await getBalances(req.userId);
    res.json(rows.map((row) => toAccount(row, balances)));
  } catch (err) {
    next(err);
  }
});

// ---------- GET /:id ----------
// One account with its current balance (404 for unknown or foreign accounts).
router.get('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const account = id ? await findAccount(req.userId, id) : null;
    if (!account) return res.status(404).json({ error: 'Account not found' });
    res.json(account);
  } catch (err) {
    next(err);
  }
});

// ---------- POST / ----------
router.post('/', async (req, res, next) => {
  try {
    const { values, errors } = await validateAccount(req.body || {}, req.userId);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    const result = await db.execute({
      sql: `INSERT INTO accounts
              (user_id, name, type, bank_name, iban_last4, opening_balance_cents, opening_date)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        req.userId, values.name, values.type, values.bank_name,
        values.iban_last4, values.opening_balance_cents, values.opening_date,
      ],
    });
    res.status(201).json(await findAccount(req.userId, Number(result.lastInsertRowid)));
  } catch (err) {
    next(err);
  }
});

// ---------- PUT /:id ----------
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id || !(await findAccount(req.userId, id))) {
      return res.status(404).json({ error: 'Account not found' });
    }

    const { values, errors } = await validateAccount(req.body || {}, req.userId, id);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    await db.execute({
      sql: `UPDATE accounts
               SET name = ?, type = ?, bank_name = ?, iban_last4 = ?,
                   opening_balance_cents = ?, opening_date = ?
             WHERE id = ? AND user_id = ?`,
      args: [
        values.name, values.type, values.bank_name, values.iban_last4,
        values.opening_balance_cents, values.opening_date, id, req.userId,
      ],
    });
    res.json(await findAccount(req.userId, id));
  } catch (err) {
    next(err);
  }
});

// ---------- PATCH /:id (archive / restore) ----------
router.patch('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id || !(await findAccount(req.userId, id))) {
      return res.status(404).json({ error: 'Account not found' });
    }
    const archived = (req.body || {}).archived;
    if (typeof archived !== 'boolean') {
      return sendValidationErrors(res, { archived: 'archived must be true or false.' });
    }

    await db.execute({
      sql: 'UPDATE accounts SET archived = ? WHERE id = ? AND user_id = ?',
      args: [archived ? 1 : 0, id, req.userId],
    });
    res.json(await findAccount(req.userId, id));
  } catch (err) {
    next(err);
  }
});

// ---------- DELETE /:id ----------
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const account = id ? await findAccount(req.userId, id) : null;
    if (!account) return res.status(404).json({ error: 'Account not found' });

    // Deleting would remove the history of its transactions -> archive instead
    if (account.transaction_count > 0) {
      return res.status(409).json({
        error: 'This account still has transactions. Archive it instead, so your history stays complete.',
      });
    }

    await db.execute({
      sql: 'DELETE FROM accounts WHERE id = ? AND user_id = ?',
      args: [id, req.userId],
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
