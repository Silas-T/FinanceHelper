/**
 * services/assetValues.js
 * -----------------------
 * Values of assets (real estate, stocks, gold …) at a given date.
 *
 * Users update the value of an asset by hand ("valuations"). The value of an
 * asset at a date is therefore:
 *   - 0                          before the purchase date (not owned yet)
 *   - the latest valuation       on or before that date
 *   - the purchase price         if there is no valuation yet
 *
 * valueAt() is a pure function (easy to test, reused by the net worth
 * history in F10); loadAssets() reads everything of one user from the database.
 */
const db = require('../db/connection');

/**
 * Value of one asset at a date.
 * @param {{ purchase_date: string, purchase_price_cents: number }} asset
 * @param {{ date: string, value_cents: number }[]} valuations sorted by date (oldest first)
 * @param {string} date "YYYY-MM-DD"
 * @returns {{ value_cents: number, value_date: string|null, source: 'valuation'|'purchase'|'not_owned' }}
 */
function valueAt(asset, valuations, date) {
  if (date < asset.purchase_date) {
    return { value_cents: 0, value_date: null, source: 'not_owned' };
  }
  let latest = null;
  for (const valuation of valuations) {
    if (valuation.date > date) break; // sorted -> later ones are all in the future
    latest = valuation;
  }
  if (latest) return { value_cents: latest.value_cents, value_date: latest.date, source: 'valuation' };
  return { value_cents: asset.purchase_price_cents, value_date: asset.purchase_date, source: 'purchase' };
}

/**
 * All assets of a user with their group and valuations (oldest first).
 * @param {number} userId
 * @param {number} [assetId] only this asset
 * @returns {Promise<object[]>}
 */
async function loadAssets(userId, assetId = null) {
  const [assetResult, valuationResult] = await Promise.all([
    db.execute({
      sql: `SELECT a.id, a.name, a.purchase_date, a.purchase_price_cents, a.notes,
                   g.id AS group_id, g.name AS group_name, g.color AS group_color,
                   g.expected_return_pct
              FROM assets a
              JOIN asset_groups g ON g.id = a.group_id
             WHERE a.user_id = ? AND (? IS NULL OR a.id = ?)
             ORDER BY a.name COLLATE NOCASE`,
      args: [userId, assetId, assetId],
    }),
    db.execute({
      sql: `SELECT v.id, v.asset_id, v.date, v.value_cents
              FROM asset_valuations v
              JOIN assets a ON a.id = v.asset_id
             WHERE a.user_id = ? AND (? IS NULL OR a.id = ?)
             ORDER BY v.date, v.id`,
      args: [userId, assetId, assetId],
    }),
  ]);

  // Group the valuations by asset
  const valuationsByAsset = new Map();
  for (const row of valuationResult.rows) {
    const id = Number(row.asset_id);
    if (!valuationsByAsset.has(id)) valuationsByAsset.set(id, []);
    valuationsByAsset.get(id).push({ id: Number(row.id), date: row.date, value_cents: Number(row.value_cents) });
  }

  return assetResult.rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    purchase_date: row.purchase_date,
    purchase_price_cents: Number(row.purchase_price_cents),
    notes: row.notes,
    group_id: Number(row.group_id),
    group_name: row.group_name,
    group_color: row.group_color,
    expected_return_pct: Number(row.expected_return_pct),
    valuations: valuationsByAsset.get(Number(row.id)) ?? [],
  }));
}

/**
 * Adds the value at `date` and the gain compared to the purchase price.
 * @param {object} asset as returned by loadAssets()
 * @param {string} date "YYYY-MM-DD"
 */
function withValue(asset, date) {
  const value = valueAt(asset, asset.valuations, date);
  const gain = value.value_cents - asset.purchase_price_cents;
  return {
    ...asset,
    current_value_cents: value.value_cents,
    value_date: value.value_date,
    value_source: value.source,
    gain_cents: gain,
    gain_pct: asset.purchase_price_cents > 0 ? (gain / asset.purchase_price_cents) * 100 : null,
  };
}

module.exports = { valueAt, loadAssets, withValue };
