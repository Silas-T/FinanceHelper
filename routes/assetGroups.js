/**
 * routes/assetGroups.js
 * ---------------------
 * Groups of assets (real estate, stocks/ETFs, precious metals …) –
 * mounted under /api/asset-groups. All routes require login.
 *
 *   GET    /api/asset-groups        default groups + the user's own groups
 *   POST   /api/asset-groups        create an own group { name, color?, expected_return_pct? }
 *   PUT    /api/asset-groups/:id    change an own group
 *   DELETE /api/asset-groups/:id    delete an own group (only while no asset uses it)
 *
 * Default groups have user_id = NULL and cannot be changed by users.
 * expected_return_pct is the yearly return the forecast (F10) assumes.
 */
const express = require('express');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const {
  cleanString,
  hasLengthBetween,
  isHexColor,
  parseId,
  hasErrors,
  sendValidationErrors,
} = require('../middleware/validate');

const router = express.Router();
router.use(requireAuth);

const DEFAULT_COLOR = '#64748b';
const MIN_RETURN = -50; // sensible limits for a yearly return in percent
const MAX_RETURN = 50;

/** Database row -> object sent to the browser */
function toGroup(row) {
  return {
    id: Number(row.id),
    name: row.name,
    color: row.color,
    expected_return_pct: Number(row.expected_return_pct),
    is_default: row.user_id === null,
    asset_count: Number(row.asset_count ?? 0),
  };
}

/** Loads the user's groups (defaults + own); "Other" is listed last. */
async function listGroups(userId, groupId = null) {
  const { rows } = await db.execute({
    sql: `SELECT g.id, g.user_id, g.name, g.color, g.expected_return_pct,
                 (SELECT COUNT(*) FROM assets a WHERE a.group_id = g.id AND a.user_id = ?) AS asset_count
            FROM asset_groups g
           WHERE (g.user_id IS NULL OR g.user_id = ?) AND (? IS NULL OR g.id = ?)
           ORDER BY g.user_id IS NOT NULL, g.name = 'Other', g.name COLLATE NOCASE`,
    args: [userId, userId, groupId, groupId],
  });
  return rows.map(toGroup);
}

/** Validates name, colour and expected return of POST and PUT. */
async function validateGroup(body, userId, ownId = null) {
  const values = {
    name: cleanString(body.name),
    color: body.color === undefined || body.color === '' ? DEFAULT_COLOR : body.color,
    expected_return_pct: body.expected_return_pct === undefined || body.expected_return_pct === ''
      ? 0 : Number(body.expected_return_pct),
  };
  const errors = {};
  if (!hasLengthBetween(values.name, 2, 40)) errors.name = 'Please enter a name with 2 to 40 characters.';
  if (!isHexColor(values.color)) errors.color = 'Please choose a valid colour.';
  if (typeof body.expected_return_pct === 'boolean' || !Number.isFinite(values.expected_return_pct)
      || values.expected_return_pct < MIN_RETURN || values.expected_return_pct > MAX_RETURN) {
    errors.expected_return_pct = `Please enter a yearly return between ${MIN_RETURN} and ${MAX_RETURN} %.`;
  }

  // Names must be unique among the defaults and the user's own groups (ignoring case)
  if (!errors.name) {
    const { rows } = await db.execute({
      sql: `SELECT id FROM asset_groups
             WHERE (user_id IS NULL OR user_id = ?) AND name = ? COLLATE NOCASE AND id IS NOT ?`,
      args: [userId, values.name, ownId],
    });
    if (rows.length > 0) errors.name = 'A group with this name already exists.';
  }
  return { values, errors };
}

/** true if the group exists and belongs to the user (defaults do not count) */
async function isOwnGroup(userId, groupId) {
  const { rows } = await db.execute({
    sql: 'SELECT id FROM asset_groups WHERE id = ? AND user_id = ?',
    args: [groupId, userId],
  });
  return rows.length > 0;
}

// ---------- GET / ----------
router.get('/', async (req, res, next) => {
  try {
    res.json(await listGroups(req.userId));
  } catch (err) {
    next(err);
  }
});

// ---------- POST / ----------
router.post('/', async (req, res, next) => {
  try {
    const { values, errors } = await validateGroup(req.body || {}, req.userId);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    const result = await db.execute({
      sql: 'INSERT INTO asset_groups (user_id, name, color, expected_return_pct) VALUES (?, ?, ?, ?)',
      args: [req.userId, values.name, values.color, values.expected_return_pct],
    });
    const [group] = await listGroups(req.userId, Number(result.lastInsertRowid));
    res.status(201).json(group);
  } catch (err) {
    next(err);
  }
});

// ---------- PUT /:id ----------
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    // Default groups and groups of other users look like "not found"
    if (!id || !(await isOwnGroup(req.userId, id))) {
      return res.status(404).json({ error: 'Asset group not found' });
    }
    const { values, errors } = await validateGroup(req.body || {}, req.userId, id);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    await db.execute({
      sql: 'UPDATE asset_groups SET name = ?, color = ?, expected_return_pct = ? WHERE id = ? AND user_id = ?',
      args: [values.name, values.color, values.expected_return_pct, id, req.userId],
    });
    const [group] = await listGroups(req.userId, id);
    res.json(group);
  } catch (err) {
    next(err);
  }
});

// ---------- DELETE /:id ----------
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id || !(await isOwnGroup(req.userId, id))) {
      return res.status(404).json({ error: 'Asset group not found' });
    }
    const [group] = await listGroups(req.userId, id);
    if (group.asset_count > 0) {
      return res.status(409).json({
        error: 'This group still contains assets. Move them to another group first.',
      });
    }
    await db.execute({ sql: 'DELETE FROM asset_groups WHERE id = ? AND user_id = ?', args: [id, req.userId] });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
