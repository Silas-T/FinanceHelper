/**
 * middleware/auth.js
 * ------------------
 * Everything around the login token:
 *   - createLoginCookie(): signs a JWT and stores it in an httpOnly cookie
 *   - clearLoginCookie():  removes the cookie again (logout)
 *   - requireAuth:         middleware that protects API routes
 *
 * Why a cookie and not localStorage?
 * An httpOnly cookie cannot be read by JavaScript in the browser, so a
 * script injected into the page could not steal the login token.
 */
const jwt = require('jsonwebtoken');

const COOKIE_NAME = 'fh_token';
const TOKEN_LIFETIME_DAYS = 7;
const isProduction = process.env.NODE_ENV === 'production';

/**
 * Secret used to sign the tokens. In production it MUST come from the
 * environment, otherwise anyone could forge tokens with the public default.
 */
function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret && secret !== 'please-change-me') return secret;
  if (isProduction) {
    throw new Error('JWT_SECRET must be set to a long random value in production');
  }
  return 'dev-only-secret-do-not-use-in-production';
}

// Shared cookie settings
const cookieOptions = {
  httpOnly: true,          // not readable by browser JavaScript
  sameSite: 'lax',         // not sent with requests from other websites (CSRF protection)
  secure: isProduction,    // HTTPS only on Render
  path: '/',
};

/** Signs a token for the user and sets it as login cookie on the response */
function createLoginCookie(res, userId) {
  const token = jwt.sign({ sub: String(userId) }, getSecret(), {
    expiresIn: `${TOKEN_LIFETIME_DAYS}d`,
  });
  res.cookie(COOKIE_NAME, token, {
    ...cookieOptions,
    maxAge: TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000,
  });
}

/** Removes the login cookie (logout) */
function clearLoginCookie(res) {
  res.clearCookie(COOKIE_NAME, cookieOptions);
}

/**
 * Middleware: only lets the request through if a valid login cookie exists.
 * Sets req.userId for the following route handlers; otherwise answers 401.
 */
function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE_NAME];
  if (!token) {
    return res.status(401).json({ error: 'Not logged in' });
  }
  try {
    const payload = jwt.verify(token, getSecret());
    req.userId = Number(payload.sub);
    return next();
  } catch {
    // Expired or tampered token -> treat as logged out
    clearLoginCookie(res);
    return res.status(401).json({ error: 'Session expired, please log in again' });
  }
}

/** Validates the secret once at start-up so a missing secret fails early */
function checkAuthConfig() {
  getSecret();
}

module.exports = { createLoginCookie, clearLoginCookie, requireAuth, checkAuthConfig };
