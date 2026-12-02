/**
 * server.js
 * ---------
 * Entry point of FinanceHelper.
 *   - loads environment variables from .env
 *   - configures Express (security headers, JSON parsing, static files)
 *   - mounts the API routes under /api
 *   - initialises the database and starts the server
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

// Security headers. Chart.js will later be loaded from cdn.jsdelivr.net,
// so that source is additionally allowed for scripts.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'", 'https://cdn.jsdelivr.net'],
      },
    },
  })
);

// Parse request bodies as JSON (100 kB is plenty for forms)
app.use(express.json({ limit: '100kb' }));

// Serve static files (HTML, CSS, JS) from public/.
// extensions: ['html'] also allows URLs without extension, e.g. /dashboard
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// ---------- API routes ----------

// Simple health check (also useful for Render): verifies the DB connection
app.get('/api/health', async (req, res, next) => {
  try {
    await db.execute('SELECT 1');
    res.json({ status: 'ok' });
  } catch (err) {
    next(err);
  }
});

// More routes follow in the next milestones, e.g.:
// app.use('/api/auth', require('./routes/auth'));

// Unknown API paths -> 404 as JSON (instead of an HTML error page)
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// ---------- Central error handling ----------
// Catches all errors so the app never crashes with a stack trace.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Invalid JSON in the request body -> 400 instead of 500
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request' });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// ---------- Start ----------
initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`FinanceHelper running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Database could not be initialised:', err);
    process.exit(1);
  });
