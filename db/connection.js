/**
 * db/connection.js
 * ----------------
 * Erstellt EINEN gemeinsamen Datenbank-Client für die ganze App.
 *
 * Wir verwenden @libsql/client, weil derselbe Code mit zwei Varianten funktioniert:
 *   - lokal:  DATABASE_URL=file:./data/finance.db   -> normale SQLite-Datei
 *   - Render: DATABASE_URL=libsql://xyz.turso.io    -> SQLite in der Turso-Cloud
 * So bleiben die Daten auch auf Render nach einem Neustart erhalten.
 */
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

// Standardwert, falls keine .env vorhanden ist: lokale Datei im Ordner data/
const url = process.env.DATABASE_URL || 'file:./data/finance.db';

// Bei einer lokalen Datei sicherstellen, dass der Ordner existiert
if (url.startsWith('file:')) {
  const filePath = url.replace(/^file:/, '');
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

const db = createClient({
  url,
  // Der Token wird nur für Turso benötigt; lokal ist er undefined
  authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
});

module.exports = db;
