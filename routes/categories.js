/**
 * routes/categories.js
 * --------------------
 * Income and expense categories – mounted under /api/categories.
 * All routes require login.
 *
 *   GET  /api/categories?kind=income|expense
 *        default categories (for everyone) + the user's own categories
 *   POST /api/categories
 *        create an own category { kind, name, color? }
 *
 * Default categories have user_id = NULL in the database. They are shown to
 * every user but can not be changed by them.
 */
const express = require('express');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const {
  cleanString,
  hasLengthBetween,
  isHexColor,
  hasErrors,
  sendValidationErrors,
} = require('../middleware/validate');

const router = express.Router();
router.use(requireAuth); // every route below needs a logged-in user

const KINDS = ['income', 'expense'];
const DEFAULT_COLOR = '#64748b';

/** Database row -> object sent to the browser */
function toCategory(row) {
  return {
    id: Number(row.id),
    kind: row.kind,
    name: row.name,
    color: row.color,
    is_default: row.user_id === null, // true = predefined, cannot be edited
  };
}

// ---------- GET / ----------
router.get('/', async (req, res, next) => {
  try {
    const kind = req.query.kind;
    if (kind !== undefined && !KINDS.includes(kind)) {
      return sendValidationErrors(res, { kind: 'kind must be "income" or "expense".' });
    }

    // Default categories first, then the user's own ones, each alphabetically.
    // "Other" is always listed last within its group, because it is the fallback.
    const { rows } = await db.execute({
      sql: `SELECT id, user_id, kind, name, color
              FROM categories
             WHERE (user_id IS NULL OR user_id = ?)
               AND (? IS NULL OR kind = ?)
             ORDER BY kind,
                      user_id IS NOT NULL,
                      name = 'Other',
                      name COLLATE NOCASE`,
      args: [req.userId, kind ?? null, kind ?? null],
    });
    res.json(rows.map(toCategory));
  } catch (err) {
    next(err);
  }
});

// ---------- POST / ----------
router.post('/', async (req, res, next) => {
  try {
    const body = req.body || {};
    const kind = body.kind;
    const name = cleanString(body.name);
    const color = body.color === undefined || body.color === '' ? DEFAULT_COLOR : body.color;

    const errors = {};
    if (!KINDS.includes(kind)) errors.kind = 'Please choose income or expense.';
    if (!hasLengthBetween(name, 2, 40)) errors.name = 'Please enter a name with 2 to 40 characters.';
    if (!isHexColor(color)) errors.color = 'Please choose a valid colour.';
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    // No two categories of the same kind with the same name (ignoring case),
    // neither among the defaults nor among the user's own categories.
    const duplicate = await db.execute({
      sql: `SELECT id FROM categories
             WHERE (user_id IS NULL OR user_id = ?)
               AND kind = ?
               AND name = ? COLLATE NOCASE`,
      args: [req.userId, kind, name],
    });
    if (duplicate.rows.length > 0) {
      return sendValidationErrors(res, { name: 'A category with this name already exists.' });
    }

    const result = await db.execute({
      sql: 'INSERT INTO categories (user_id, kind, name, color) VALUES (?, ?, ?, ?)',
      args: [req.userId, kind, name, color],
    });
    res.status(201).json({
      id: Number(result.lastInsertRowid),
      kind,
      name,
      color,
      is_default: false,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
