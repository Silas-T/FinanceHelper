/**
 * routes/assets.js
 * ----------------
 * Assets such as a flat, an ETF portfolio or gold – mounted under /api/assets.
 * All routes require login and only ever touch the user's own assets.
 *
 *   GET    /api/assets                     all assets + totals + value per group
 *   POST   /api/assets                     create an asset
 *   GET    /api/assets/:id                 one asset with its valuations
 *   PUT    /api/assets/:id                 change an asset
 *   DELETE /api/assets/:id                 delete an asset and its valuations
 *   GET    /api/assets/:id/valuations      value history of one asset
 *   POST   /api/assets/:id/valuations      record a new value { date, value_cents }
 *   DELETE /api/assets/:id/valuations/:valuationId
 *
 * Amounts are integer cents. The current value is the latest valuation or,
 * without one, the purchase price (see services/assetValues.js).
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
const { loadAssets, withValue } = require('../services/assetValues');

const router = express.Router();
router.use(requireAuth);

const notFound = (res) => res.status(404).json({ error: 'Asset not found' });

/** One asset of the user with its current value, or null */
async function findAsset(userId, assetId) {
  const [asset] = await loadAssets(userId, assetId);
  return asset ? withValue(asset, todayIso()) : null;
}

/** true for a whole number of cents that is 0 or more */
function isValidValue(cents) {
  return isValidCents(cents) && cents >= 0;
}

/**
 * Validates the fields of POST and PUT.
 * @param {object} body request body
 * @param {number} userId
 * @param {object|null} current the existing asset when editing
 */
async function validateAsset(body, userId, current = null) {
  const values = {
    name: cleanString(body.name),
    group_id: typeof body.group_id === 'number' || typeof body.group_id === 'string'
      ? parseId(body.group_id) : null,
    purchase_date: body.purchase_date,
    purchase_price_cents: body.purchase_price_cents,
    notes: cleanString(body.notes) || null,
  };
  const errors = {};
  if (!hasLengthBetween(values.name, 1, 60)) errors.name = 'Please enter a name (max. 60 characters).';
  if (!values.group_id) errors.group_id = 'Please choose a group.';
  if (!isValidIsoDate(values.purchase_date)) {
    errors.purchase_date = 'Please enter a valid date.';
  } else if (!isNotInFuture(values.purchase_date)) {
    errors.purchase_date = 'The purchase date cannot be in the future.';
  } else if (current?.valuations.length && values.purchase_date > current.valuations[0].date) {
    // Values recorded before the purchase would make no sense
    errors.purchase_date = 'The purchase date must be on or before the first recorded value ('
      + current.valuations[0].date + ').';
  }
  if (!isValidValue(values.purchase_price_cents)) {
    errors.purchase_price_cents = 'Please enter a price of 0 or more.';
  }
  if (body.notes != null && typeof body.notes !== 'string') errors.notes = 'Please enter text.';
  else if (values.notes && values.notes.length > 500) errors.notes = 'Notes can have at most 500 characters.';

  // The group must be a default group or one of the user's own groups
  if (values.group_id) {
    const { rows } = await db.execute({
      sql: 'SELECT id FROM asset_groups WHERE id = ? AND (user_id IS NULL OR user_id = ?)',
      args: [values.group_id, userId],
    });
    if (rows.length === 0) errors.group_id = 'Please choose a group.';
  }

  // Unique name per user, so assets can be told apart
  if (!errors.name) {
    const { rows } = await db.execute({
      sql: 'SELECT id FROM assets WHERE user_id = ? AND name = ? COLLATE NOCASE AND id IS NOT ?',
      args: [userId, values.name, current?.id ?? null],
    });
    if (rows.length > 0) errors.name = 'You already have an asset with this name.';
  }
  return { values, errors };
}

/** Validates { date, value_cents } of a new valuation. */
function validateValuation(body, asset) {
  const errors = {};
  if (!isValidIsoDate(body.date)) {
    errors.date = 'Please enter a valid date.';
  } else if (!isNotInFuture(body.date)) {
    errors.date = 'The date cannot be in the future.';
  } else if (asset && body.date < asset.purchase_date) {
    errors.date = 'The date cannot be before the purchase date (' + asset.purchase_date + ').';
  }
  if (!isValidValue(body.value_cents)) errors.value_cents = 'Please enter a value of 0 or more.';
  return errors;
}

/**
 * Saves a valuation. One value per day: a second value on the same date
 * replaces the first one (e.g. a typo corrected right away).
 */
async function saveValuation(assetId, date, valueCents) {
  const { rows } = await db.execute({
    sql: 'SELECT id FROM asset_valuations WHERE asset_id = ? AND date = ?',
    args: [assetId, date],
  });
  if (rows.length > 0) {
    await db.execute({
      sql: 'UPDATE asset_valuations SET value_cents = ? WHERE id = ?',
      args: [valueCents, rows[0].id],
    });
  } else {
    await db.execute({
      sql: 'INSERT INTO asset_valuations (asset_id, date, value_cents) VALUES (?, ?, ?)',
      args: [assetId, date, valueCents],
    });
  }
}

// ---------- GET / ----------
// Assets with current value, plus the totals and the value per group (for the donut).
router.get('/', async (req, res, next) => {
  try {
    const today = todayIso();
    const assets = (await loadAssets(req.userId)).map((asset) => withValue(asset, today));

    const groups = new Map();
    for (const asset of assets) {
      if (!groups.has(asset.group_id)) {
        groups.set(asset.group_id, {
          group_id: asset.group_id,
          name: asset.group_name,
          color: asset.group_color,
          value_cents: 0,
          asset_count: 0,
        });
      }
      const group = groups.get(asset.group_id);
      group.value_cents += asset.current_value_cents;
      group.asset_count += 1;
    }

    const totalValue = assets.reduce((sum, asset) => sum + asset.current_value_cents, 0);
    const totalPurchase = assets.reduce((sum, asset) => sum + asset.purchase_price_cents, 0);
    res.json({
      today,
      total_value_cents: totalValue,
      total_purchase_cents: totalPurchase,
      gain_cents: totalValue - totalPurchase,
      gain_pct: totalPurchase > 0 ? ((totalValue - totalPurchase) / totalPurchase) * 100 : null,
      groups: [...groups.values()]
        .map((group) => ({ ...group, share_pct: totalValue > 0 ? (group.value_cents / totalValue) * 100 : 0 }))
        .sort((a, b) => b.value_cents - a.value_cents || a.name.localeCompare(b.name)),
      assets,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- POST / ----------
// Optional current_value_cents: today's value right away (e.g. a flat bought years ago).
router.post('/', async (req, res, next) => {
  try {
    const body = req.body || {};
    const { values, errors } = await validateAsset(body, req.userId);
    const hasCurrentValue = body.current_value_cents !== undefined && body.current_value_cents !== null
      && body.current_value_cents !== '';
    if (hasCurrentValue && !isValidValue(body.current_value_cents)) {
      errors.current_value_cents = 'Please enter a value of 0 or more.';
    }
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    const result = await db.execute({
      sql: `INSERT INTO assets (user_id, group_id, name, purchase_date, purchase_price_cents, notes)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [req.userId, values.group_id, values.name, values.purchase_date,
        values.purchase_price_cents, values.notes],
    });
    const id = Number(result.lastInsertRowid);
    // Only store a valuation if it adds information (a value other than the price).
    // Its date is today, but never before the purchase date.
    if (hasCurrentValue && body.current_value_cents !== values.purchase_price_cents) {
      const today = todayIso();
      await saveValuation(id, today > values.purchase_date ? today : values.purchase_date,
        body.current_value_cents);
    }
    res.status(201).json(await findAsset(req.userId, id));
  } catch (err) {
    next(err);
  }
});

// ---------- GET /:id ----------
router.get('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const asset = id ? await findAsset(req.userId, id) : null;
    if (!asset) return notFound(res);
    res.json(asset);
  } catch (err) {
    next(err);
  }
});

// ---------- PUT /:id ----------
router.put('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const current = id ? await findAsset(req.userId, id) : null;
    if (!current) return notFound(res);

    const { values, errors } = await validateAsset(req.body || {}, req.userId, current);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    await db.execute({
      sql: `UPDATE assets
               SET group_id = ?, name = ?, purchase_date = ?, purchase_price_cents = ?, notes = ?
             WHERE id = ? AND user_id = ?`,
      args: [values.group_id, values.name, values.purchase_date, values.purchase_price_cents,
        values.notes, id, req.userId],
    });
    res.json(await findAsset(req.userId, id));
  } catch (err) {
    next(err);
  }
});

// ---------- DELETE /:id ----------
router.delete('/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!id || !(await findAsset(req.userId, id))) return notFound(res);

    // Explicit statements instead of relying on ON DELETE CASCADE, because the
    // foreign key setting is per connection and not guaranteed on Turso.
    await db.batch([
      { sql: 'UPDATE loans SET linked_asset_id = NULL WHERE linked_asset_id = ? AND user_id = ?', args: [id, req.userId] },
      { sql: 'DELETE FROM asset_valuations WHERE asset_id = ?', args: [id] },
      { sql: 'DELETE FROM assets WHERE id = ? AND user_id = ?', args: [id, req.userId] },
    ], 'write');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ---------- GET /:id/valuations ----------
router.get('/:id/valuations', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const asset = id ? await findAsset(req.userId, id) : null;
    if (!asset) return notFound(res);
    res.json(asset.valuations);
  } catch (err) {
    next(err);
  }
});

// ---------- POST /:id/valuations ----------
// Returns the whole asset, so the page can redraw the card with the new value.
router.post('/:id/valuations', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const asset = id ? await findAsset(req.userId, id) : null;
    if (!asset) return notFound(res);

    const body = req.body || {};
    const errors = validateValuation(body, asset);
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    await saveValuation(id, body.date, body.value_cents);
    res.status(201).json(await findAsset(req.userId, id));
  } catch (err) {
    next(err);
  }
});

// ---------- DELETE /:id/valuations/:valuationId ----------
router.delete('/:id/valuations/:valuationId', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const valuationId = parseId(req.params.valuationId);
    const asset = id ? await findAsset(req.userId, id) : null;
    if (!asset || !valuationId || !asset.valuations.some((v) => v.id === valuationId)) {
      return res.status(404).json({ error: 'Value not found' });
    }
    await db.execute({
      sql: 'DELETE FROM asset_valuations WHERE id = ? AND asset_id = ?',
      args: [valuationId, id],
    });
    res.json(await findAsset(req.userId, id));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
