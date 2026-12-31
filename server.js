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
const cookieParser = require('cookie-parser');
const { initDatabase } = require('./db/init');
const { checkAuthConfig } = require('./middleware/auth');
const db = require('./db/connection');

const app = express();
const PORT = process.env.PORT || 3000;

// On Render the app runs behind a proxy. Trusting the first proxy lets
// Express see the real client IP (needed for the login rate limit).
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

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

// Read cookies (the login token is stored in an httpOnly cookie)
app.use(cookieParser());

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

// Sign-up, login, logout, current user
app.use('/api/auth', require('./routes/auth'));

// Income and expense categories (defaults + user-defined)
app.use('/api/categories', require('./routes/categories'));

// Bank accounts incl. current balances
app.use('/api/accounts', require('./routes/accounts'));

app.use('/api/transactions', require('./routes/transactions'));

app.use('/api/analysis', require('./routes/analysis'));

// Assets with manual value updates, and their groups (real estate, stocks …)
app.use('/api/asset-groups', require('./routes/assetGroups'));
app.use('/api/assets', require('./routes/assets'));

// Loans with repayment schedule and extra repayments
app.use('/api/loans', require('./routes/loans'));

// Net worth history and forecast
app.use('/api/wealth', require('./routes/wealth'));

// Dashboard: key figures, balances, recent and upcoming payments in one response
app.use('/api/dashboard', require('./routes/dashboard'));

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
// Fail early if the login secret is missing in production
checkAuthConfig();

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
