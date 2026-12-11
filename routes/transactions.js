const express = require('express');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const {
  cleanString, hasErrors, isValidCents, isValidIsoDate, parseId, sendValidationErrors, todayIso,
} = require('../middleware/validate');
const { transactionPeriod } = require('../middleware/transactionPeriod');
const { INTERVALS, monthlyAmount, nextOccurrence } = require('../services/recurrence');
const { KINDS, selectTransactions, transactionsInPeriod } = require('../services/transactions');

const router = express.Router();
router.use(requireAuth);

const EDITABLE_TRANSACTION = "id = ? AND user_id = ? AND kind IN ('income', 'expense')";
const EDITABLE_FIELDS = [
  'kind', 'amount_cents', 'account_id', 'category_id', 'date', 'description',
  'is_recurring', 'interval', 'interval_count', 'end_date',
];

function parseAmount(value) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(cleanString(value));
  if (!match) return NaN;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

function positiveId(value) {
  const id = typeof value === 'number' || typeof value === 'string' ? parseId(value) : null;
  return Number.isSafeInteger(id) ? id : null;
}

function readFields(body, current) {
  const errors = {};
  const values = {
    kind: body.kind,
    amount_cents: parseAmount(body.amount),
    account_id: positiveId(body.account_id),
    category_id: positiveId(body.category_id),
    date: body.date,
    description: cleanString(body.description) || null,
    is_recurring: body.is_recurring === true ? 1 : 0,
    interval: null,
    interval_count: 1,
    end_date: null,
  };
  if (!KINDS.includes(values.kind)) errors.kind = 'Please choose income or expense.';
  if (!isValidCents(values.amount_cents) || values.amount_cents < 1) {
    errors.amount = 'Enter a positive amount up to €10,000,000,000 with at most two decimal places.';
  }
  if (!values.account_id) errors.account_id = 'Please choose an account.';
  if (!values.category_id) errors.category_id = 'Please choose a category.';
  if (!isValidIsoDate(values.date)) errors.date = 'Please enter a valid date.';
  if ((body.description != null && typeof body.description !== 'string') || values.description?.length > 200) {
    errors.description = 'Enter a description with at most 200 characters.';
  }
  if (body.is_recurring !== undefined && typeof body.is_recurring !== 'boolean') {
    errors.is_recurring = 'Please choose whether this payment repeats.';
  }

  if (values.is_recurring) {
    values.interval = body.interval;
    values.interval_count = positiveId(body.interval_count ?? 1);
    values.end_date = body.end_date === '' || body.end_date == null ? null : body.end_date;
    if (!INTERVALS.includes(values.interval)) errors.interval = 'Please choose a repeat interval.';
    if (!values.interval_count) errors.interval_count = 'Enter a positive whole number.';
    // Ending a one-occurrence series can leave an existing rule ending on its start date.
    const retainedSingleDate = current?.date === values.date && current?.end_date === values.end_date;
    if (values.end_date !== null && (!isValidIsoDate(values.end_date)
        || (values.end_date <= values.date && !retainedSingleDate))) {
      errors.end_date = 'The end date must be after the start date.';
    }
  }
  return { errors, values };
}

async function validateLinks(userId, values, current) {
  const { rows: [links] } = await db.execute({
    sql: `SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ? AND user_id = ?
                          AND (archived = 0 OR id = ?)) AS account_ok,
                 EXISTS(SELECT 1 FROM categories WHERE id = ? AND kind = ?
                          AND (user_id IS NULL OR user_id = ?)) AS category_ok`,
    args: [values.account_id, userId, current?.account_id ?? null,
      values.category_id, values.kind, userId],
  });
  const errors = {};
  if (!links.account_ok) errors.account_id = 'Please choose one of your active accounts.';
  if (!links.category_ok) errors.category_id = 'Please choose an available category for this type.';
  return errors;
}

async function findTransaction(userId, id) {
  const [row] = await selectTransactions(userId, ' AND t.id = ?', [id]);
  return row;
}

function notFound(res) {
  return res.status(404).json({ error: 'Transaction not found' });
}

router.get('/', async (req, res, next) => {
  try {
    const { from, to, errors } = transactionPeriod(req.query);
    const { kind } = req.query;
    const account = positiveId(req.query.account);
    const category = req.query.category === 'uncategorized' ? 'uncategorized' : positiveId(req.query.category);
    if (kind !== undefined && !KINDS.includes(kind)) errors.kind = 'Please choose income or expense.';
    if (req.query.account !== undefined && !account) errors.account = 'Please choose a valid account.';
    if (req.query.category !== undefined && !category) errors.category = 'Please choose a valid category.';
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    const transactions = [];
    for await (const transaction of transactionsInPeriod(req.userId, { from, to, kind, account, category })) {
      transactions.push(transaction);
    }
    transactions.sort((a, b) => b.occurrence_date.localeCompare(a.occurrence_date) || b.id - a.id);
    res.json(transactions);
  } catch (error) {
    next(error);
  }
});

router.get('/recurring', async (req, res, next) => {
  try {
    const today = todayIso();
    const rows = await selectTransactions(req.userId, ' AND t.is_recurring = 1 ORDER BY t.date, t.id');
    res.json(rows.map((row) => {
      const next = nextOccurrence(row, today);
      return { ...row, next_due_date: next, monthly_amount_cents: next ? monthlyAmount(row) : 0 };
    }).sort((a, b) => (a.next_due_date ?? '9999-99-99').localeCompare(b.next_due_date ?? '9999-99-99')));
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = positiveId(req.params.id);
    const row = id && await findTransaction(req.userId, id);
    if (!row) return notFound(res);
    res.json(row);
  } catch (error) {
    next(error);
  }
});

async function save(req, res, next) {
  try {
    const editing = req.method === 'PUT';
    const id = editing ? positiveId(req.params.id) : null;
    const current = id && await findTransaction(req.userId, id);
    if (editing && !current) return notFound(res);

    const { errors, values } = readFields(req.body || {}, current);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);
    const linkErrors = await validateLinks(req.userId, values, current);
    if (hasErrors(linkErrors)) return sendValidationErrors(res, linkErrors);

    const args = EDITABLE_FIELDS.map((field) => values[field]);
    const result = await db.execute(editing ? {
      sql: `UPDATE transactions SET ${EDITABLE_FIELDS.map((field) => field + ' = ?').join(', ')}
             WHERE ${EDITABLE_TRANSACTION}`,
      args: [...args, id, req.userId],
    } : {
      sql: `INSERT INTO transactions (${EDITABLE_FIELDS.join(', ')}, user_id)
             VALUES (${EDITABLE_FIELDS.map(() => '?').join(', ')}, ?)`,
      args: [...args, req.userId],
    });

    if (result.rowsAffected === 0) return notFound(res);
    const saved = await findTransaction(req.userId, id ?? Number(result.lastInsertRowid));
    res.status(editing ? 200 : 201).json(saved);
  } catch (error) {
    next(error);
  }
}
router.post('/', save);
router.put('/:id', save);

router.delete('/:id', async (req, res, next) => {
  try {
    const result = await db.execute({
      sql: `DELETE FROM transactions WHERE ${EDITABLE_TRANSACTION}`,
      args: [positiveId(req.params.id), req.userId],
    });
    if (result.rowsAffected === 0) return notFound(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/end', async (req, res, next) => {
  try {
    const id = positiveId(req.params.id);
    const today = todayIso();
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    // Keep dates before today. A series that has not started has no history to keep.
    const [ended, removed] = await db.batch([
      {
        sql: `UPDATE transactions SET end_date = CASE
                WHEN end_date IS NULL OR end_date > ? THEN ? ELSE end_date END
               WHERE ${EDITABLE_TRANSACTION} AND is_recurring = 1 AND date < ?`,
        args: [yesterday, yesterday, id, req.userId, today],
      },
      {
        sql: `DELETE FROM transactions
               WHERE ${EDITABLE_TRANSACTION} AND is_recurring = 1 AND date >= ?`,
        args: [id, req.userId, today],
      },
    ], 'write');
    if (ended.rowsAffected + removed.rowsAffected === 0) return notFound(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = router;
