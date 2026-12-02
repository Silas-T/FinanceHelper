/**
 * middleware/validate.js
 * ----------------------
 * Small, reusable validation helpers for request bodies.
 *
 * Pattern used in the routes:
 *   const errors = {};
 *   if (!isNonEmptyString(body.name)) errors.name = 'Please enter a name.';
 *   if (hasErrors(errors)) return sendValidationErrors(res, errors);
 *
 * The response format is the one agreed for the whole API:
 *   400 { error: "Please check your input.", errors: { field: "message" } }
 * The frontend shows each message directly below the matching form field.
 */

// Simple, practical email check: something@something.tld, no spaces
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Returns the value as trimmed string, or '' for anything that is not a string */
function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** true if value is a string with at least one non-space character */
function isNonEmptyString(value) {
  return cleanString(value).length > 0;
}

/** true if the trimmed string length lies between min and max (inclusive) */
function hasLengthBetween(value, min, max) {
  const length = cleanString(value).length;
  return length >= min && length <= max;
}

/** true if value looks like a valid email address (max. 254 chars, RFC limit) */
function isValidEmail(value) {
  const email = cleanString(value);
  return email.length <= 254 && EMAIL_PATTERN.test(email);
}

/** Normalises an email for storage and lookup (trimmed, lower case) */
function normaliseEmail(value) {
  return cleanString(value).toLowerCase();
}

/**
 * Password rule for the whole app: at least 8 characters and at least one digit.
 * Max. 72 characters because bcrypt only uses the first 72 bytes.
 */
function isValidPassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 72 && /\d/.test(value);
}

/** true if value is a colour in the form "#1d5fd8" */
function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

/**
 * Converts a URL parameter like req.params.id into a positive integer.
 * Returns null for anything else ("abc", "-1", "1.5"), so routes can answer 404.
 */
function parseId(value) {
  return /^[1-9]\d{0,15}$/.test(String(value)) ? Number(value) : null;
}

/** true if the errors object contains at least one entry */
function hasErrors(errors) {
  return Object.keys(errors).length > 0;
}

/** Sends the standard 400 validation response */
function sendValidationErrors(res, errors, message = 'Please check your input.') {
  return res.status(400).json({ error: message, errors });
}

module.exports = {
  cleanString,
  isNonEmptyString,
  hasLengthBetween,
  isValidEmail,
  normaliseEmail,
  isValidPassword,
  isHexColor,
  parseId,
  hasErrors,
  sendValidationErrors,
};
