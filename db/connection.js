/**
 * db/connection.js
 * ----------------
 * Creates ONE shared database client for the whole app.
 *
 * We use @libsql/client because the same code works in two setups:
 *   - local:  DATABASE_URL=file:./data/finance.db   -> plain SQLite file
 *   - Render: DATABASE_URL=libsql://xyz.turso.io    -> SQLite in the Turso cloud
 * This way the data survives restarts on Render as well.
 */
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

// Default if no .env exists: local file in the data/ folder
const url = process.env.DATABASE_URL || 'file:./data/finance.db';

// For a local file, make sure the folder exists
if (url.startsWith('file:')) {
  const filePath = url.replace(/^file:/, '');
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

const db = createClient({
  url,
  // The token is only needed for Turso; locally it is undefined
  authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
});

module.exports = db;
