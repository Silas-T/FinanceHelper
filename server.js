/**
 * server.js
 * ---------
 * Einstiegspunkt von FinanceHelper.
 *   - lädt Umgebungsvariablen aus .env
 *   - konfiguriert Express (Sicherheits-Header, JSON, statische Dateien)
 *   - bindet die API-Routen unter /api ein
 *   - initialisiert die Datenbank und startet den Server
 */
require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { initDatabase } = require('./db/init');
const db = require('./db/connection');

const app = express();
const PORT = process.env.PORT || 3000;

// ---------- Middleware ----------

// Sicherheits-Header. Chart.js wird später von cdn.jsdelivr.net geladen,
// deshalb ist diese Quelle für Skripte zusätzlich erlaubt.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'", 'https://cdn.jsdelivr.net'],
      },
    },
  })
);

// Request-Body als JSON lesen (max. 100 kB reicht für Formulare)
app.use(express.json({ limit: '100kb' }));

// Statische Dateien (HTML, CSS, JS) aus public/ ausliefern.
// extensions: ['html'] erlaubt auch URLs ohne Endung, z. B. /dashboard
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// ---------- API-Routen ----------

// Einfacher Gesundheitscheck (auch für Render nützlich): prüft die DB-Verbindung
app.get('/api/health', async (req, res, next) => {
  try {
    await db.execute('SELECT 1');
    res.json({ status: 'ok' });
  } catch (err) {
    next(err);
  }
});

// Weitere Routen folgen in den nächsten Meilensteinen, z. B.:
// app.use('/api/auth', require('./routes/auth'));

// Unbekannte API-Pfade -> 404 als JSON (statt HTML-Fehlerseite)
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpunkt nicht gefunden' });
});

// ---------- Zentrale Fehlerbehandlung ----------
// Fängt alle Fehler ab, damit die App nie mit einem Stacktrace abstürzt.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Ungültiges JSON im Request-Body -> 400 statt 500
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Ungültiges JSON im Request' });
  }
  console.error(err);
  res.status(500).json({ error: 'Interner Serverfehler' });
});

// ---------- Start ----------
initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`FinanceHelper läuft auf http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Datenbank konnte nicht initialisiert werden:', err);
    process.exit(1);
  });
