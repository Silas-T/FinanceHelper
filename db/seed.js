/**
 * db/seed.js
 * ----------
 * Standarddaten, die jeder Nutzer sieht (user_id = NULL):
 *   - vorgefertigte Kategorien für Einnahmen und Ausgaben
 *   - vorgefertigte Gruppen für Vermögenswerte
 * Nutzer können später zusätzlich eigene Kategorien/Gruppen anlegen.
 *
 * Die Vergleichswerte (benchmark_spending) folgen in Meilenstein 4,
 * sobald die Zahlen aus der Destatis-Quelle übernommen sind.
 */

// comparison_key verknüpft eine Ausgabenkategorie mit den Vergleichsdaten.
const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Wohnen / Miete',           color: '#2563eb', comparison_key: 'housing' },
  { name: 'Nebenkosten & Energie',    color: '#0891b2', comparison_key: 'energy' },
  { name: 'Lebensmittel',             color: '#16a34a', comparison_key: 'food' },
  { name: 'Restaurant / Café',        color: '#ca8a04', comparison_key: 'restaurants' },
  { name: 'Mobilität',                color: '#9333ea', comparison_key: 'transport' },
  { name: 'Versicherungen',           color: '#475569', comparison_key: 'insurance' },
  { name: 'Kommunikation / Internet', color: '#0d9488', comparison_key: 'communication' },
  { name: 'Freizeit & Kultur',        color: '#db2777', comparison_key: 'leisure' },
  { name: 'Gesundheit',               color: '#dc2626', comparison_key: 'health' },
  { name: 'Kleidung',                 color: '#ea580c', comparison_key: 'clothing' },
  { name: 'Bildung',                  color: '#4f46e5', comparison_key: 'education' },
  { name: 'Abos',                     color: '#7c3aed', comparison_key: 'leisure' },
  { name: 'Urlaub',                   color: '#0284c7', comparison_key: 'leisure' },
  { name: 'Sonstiges',                color: '#64748b', comparison_key: 'other' },
];

const DEFAULT_INCOME_CATEGORIES = [
  { name: 'Gehalt',                       color: '#16a34a' },
  { name: 'Nebenjob',                     color: '#65a30d' },
  { name: 'Kapitalerträge',               color: '#0891b2' },
  { name: 'Mieteinnahmen',                color: '#2563eb' },
  { name: 'Kindergeld / Sozialleistungen', color: '#9333ea' },
  { name: 'Geschenke',                    color: '#db2777' },
  { name: 'Sonstiges',                    color: '#64748b' },
];

// expected_return_pct = angenommene jährliche Wertentwicklung (änderbar)
const DEFAULT_ASSET_GROUPS = [
  { name: 'Immobilien',         color: '#2563eb', expected_return_pct: 2 },
  { name: 'Aktien / ETFs',      color: '#16a34a', expected_return_pct: 6 },
  { name: 'Edelmetalle',        color: '#ca8a04', expected_return_pct: 3 },
  { name: 'Krypto',             color: '#9333ea', expected_return_pct: 0 },
  { name: 'Anleihen',           color: '#0891b2', expected_return_pct: 2.5 },
  { name: 'Bargeld / Tagesgeld', color: '#64748b', expected_return_pct: 1.5 },
  { name: 'Sonstiges',          color: '#94a3b8', expected_return_pct: 0 },
];

/**
 * Fügt die Standarddaten ein – aber nur, wenn noch keine vorhanden sind.
 * Dadurch kann seed() bei jedem Serverstart gefahrlos aufgerufen werden.
 * @param {import('@libsql/client').Client} db
 */
async function seed(db) {
  const { rows } = await db.execute(
    'SELECT COUNT(*) AS n FROM categories WHERE user_id IS NULL'
  );
  if (Number(rows[0].n) > 0) return; // bereits befüllt

  // Alle Inserts als eine Transaktion (batch) -> ganz oder gar nicht
  const statements = [
    ...DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
      sql: 'INSERT INTO categories (user_id, kind, name, color, comparison_key) VALUES (NULL, ?, ?, ?, ?)',
      args: ['expense', c.name, c.color, c.comparison_key],
    })),
    ...DEFAULT_INCOME_CATEGORIES.map((c) => ({
      sql: 'INSERT INTO categories (user_id, kind, name, color) VALUES (NULL, ?, ?, ?)',
      args: ['income', c.name, c.color],
    })),
    ...DEFAULT_ASSET_GROUPS.map((g) => ({
      sql: 'INSERT INTO asset_groups (user_id, name, color, expected_return_pct) VALUES (NULL, ?, ?, ?)',
      args: [g.name, g.color, g.expected_return_pct],
    })),
  ];
  await db.batch(statements, 'write');
  console.log('[seed] Standard-Kategorien und Asset-Gruppen angelegt');
}

module.exports = { seed };
