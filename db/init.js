/**
 * db/init.js
 * ----------
 * Wird beim Serverstart aufgerufen:
 *   1. Fremdschlüssel aktivieren (SQLite hat sie standardmäßig aus)
 *   2. schema.sql ausführen (legt fehlende Tabellen an)
 *   3. Standarddaten einfügen, falls die Datenbank neu ist
 */
const fs = require('fs');
const path = require('path');
const db = require('./connection');
const { seed } = require('./seed');

async function initDatabase() {
  await db.execute('PRAGMA foreign_keys = ON');

  // executeMultiple führt mehrere durch ";" getrennte SQL-Anweisungen aus
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await db.executeMultiple(schema);

  await seed(db);
  console.log('[db] Datenbank bereit');
}

module.exports = { initDatabase };
