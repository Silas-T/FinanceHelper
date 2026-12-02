/**
 * db/init.js
 * ----------
 * Called on server start:
 *   1. enable foreign keys (SQLite has them off by default)
 *   2. run schema.sql (creates missing tables)
 *   3. insert default data if the database is new
 */
const fs = require('fs');
const path = require('path');
const db = require('./connection');
const { seed } = require('./seed');

async function initDatabase() {
  await db.execute('PRAGMA foreign_keys = ON');

  // executeMultiple runs several SQL statements separated by ";"
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await db.executeMultiple(schema);

  await seed(db);
  console.log('[db] Database ready');
}

module.exports = { initDatabase };
