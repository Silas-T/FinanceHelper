/**
 * routes/dashboard.js
 * -------------------
 * GET /api/dashboard – all figures for the dashboard page in one response.
 * The calculation lives in services/dashboard.js; this file only handles HTTP.
 */
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { buildDashboard } = require('../services/dashboard');

const router = express.Router();
router.use(requireAuth); // only for logged-in users, always their own data

router.get('/', async (req, res, next) => {
  try {
    res.json(await buildDashboard(req.userId));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
