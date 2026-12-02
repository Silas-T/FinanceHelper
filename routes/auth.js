/**
 * routes/auth.js
 * --------------
 * Sign-up, login, logout and "who am I" – mounted under /api/auth.
 *
 *   POST /api/auth/register        create a user and log them in
 *   POST /api/auth/login           log in with email + password
 *   POST /api/auth/logout          delete the login cookie
 *   GET  /api/auth/me              current user (401 if not logged in)
 *   GET  /api/auth/income-brackets list of income brackets for the forms
 *
 * Request and response fields use snake_case, like the database columns.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('../db/connection');
const { INCOME_BRACKETS } = require('../config/constants');
const { createLoginCookie, clearLoginCookie, requireAuth } = require('../middleware/auth');
const {
  cleanString,
  hasLengthBetween,
  isValidEmail,
  normaliseEmail,
  isValidPassword,
  hasErrors,
  sendValidationErrors,
} = require('../middleware/validate');

const router = express.Router();

// Cost factor for bcrypt: 12 rounds take ~250 ms – slow enough to make
// guessing passwords expensive, fast enough for a normal login.
const BCRYPT_ROUNDS = 12;

// Hash of a random password. Used when an email does not exist, so a failed
// login takes the same time either way and does not reveal registered emails.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-1', BCRYPT_ROUNDS);

// Protects login and sign-up against password guessing:
// max. 20 attempts per 15 minutes per IP address.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

/** Converts a database row into the user object sent to the browser (never the hash!) */
function toPublicUser(row) {
  return {
    id: Number(row.id),
    email: row.email,
    display_name: row.display_name,
    income_bracket: row.income_bracket,
    household_size: Number(row.household_size),
  };
}

const allowedBrackets = new Set(INCOME_BRACKETS.map((b) => b.value));

// ---------- GET /income-brackets ----------
// Public, so the sign-up form can fill its dropdown.
router.get('/income-brackets', (req, res) => {
  res.json(INCOME_BRACKETS);
});

// ---------- POST /register ----------
router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const body = req.body || {};
    const displayName = cleanString(body.display_name);
    const email = normaliseEmail(body.email);
    const password = body.password;
    const incomeBracket = cleanString(body.income_bracket) || null; // optional

    // 1. Validate every field and collect all errors at once
    const errors = {};
    if (!hasLengthBetween(displayName, 2, 60)) {
      errors.display_name = 'Please enter a name with 2 to 60 characters.';
    }
    if (!isValidEmail(email)) {
      errors.email = 'Please enter a valid email address.';
    }
    if (!isValidPassword(password)) {
      errors.password = 'The password needs at least 8 characters and one digit.';
    }
    if (body.password_confirm !== password) {
      errors.password_confirm = 'The passwords do not match.';
    }
    if (incomeBracket !== null && !allowedBrackets.has(incomeBracket)) {
      errors.income_bracket = 'Please choose an income bracket from the list.';
    }
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    // 2. Email must not be registered yet
    const existing = await db.execute({
      sql: 'SELECT id FROM users WHERE email = ?',
      args: [email],
    });
    if (existing.rows.length > 0) {
      return sendValidationErrors(res, { email: 'An account with this email already exists.' });
    }

    // 3. Store the user with a hashed password (never the password itself)
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const result = await db.execute({
      sql: `INSERT INTO users (email, password_hash, display_name, income_bracket)
            VALUES (?, ?, ?, ?)`,
      args: [email, passwordHash, displayName, incomeBracket],
    });
    const userId = Number(result.lastInsertRowid);

    // 4. Log the new user in right away
    createLoginCookie(res, userId);
    res.status(201).json({
      user: {
        id: userId,
        email,
        display_name: displayName,
        income_bracket: incomeBracket,
        household_size: 1,
      },
    });
  } catch (err) {
    // Two sign-ups with the same email at the same moment -> UNIQUE constraint
    if (String(err.message).includes('UNIQUE')) {
      return sendValidationErrors(res, { email: 'An account with this email already exists.' });
    }
    next(err);
  }
});

// ---------- POST /login ----------
router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const body = req.body || {};
    const email = normaliseEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';

    // Empty fields get their own message per field
    const errors = {};
    if (!email) errors.email = 'Please enter your email address.';
    if (!password) errors.password = 'Please enter your password.';
    if (hasErrors(errors)) return sendValidationErrors(res, errors);

    const { rows } = await db.execute({
      sql: 'SELECT * FROM users WHERE email = ?',
      args: [email],
    });
    const user = rows[0];

    // Always run bcrypt (with a dummy hash if the user does not exist),
    // so the response time does not reveal whether the email is registered.
    const passwordOk = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

    if (!user || !passwordOk) {
      // Deliberately the same message for "unknown email" and "wrong password"
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }

    createLoginCookie(res, user.id);
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    next(err);
  }
});

// ---------- POST /logout ----------
// Works even when not logged in, so the button never shows an error.
router.post('/logout', (req, res) => {
  clearLoginCookie(res);
  res.status(204).end();
});

// ---------- GET /me ----------
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await db.execute({
      sql: 'SELECT * FROM users WHERE id = ?',
      args: [req.userId],
    });
    if (rows.length === 0) {
      // Token is valid but the user was deleted -> log out
      clearLoginCookie(res);
      return res.status(401).json({ error: 'Not logged in' });
    }
    res.json({ user: toPublicUser(rows[0]) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
