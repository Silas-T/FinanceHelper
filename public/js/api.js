/**
 * api.js
 * ------
 * Small wrapper around fetch() for all calls to the FinanceHelper API.
 *   - sends/receives JSON
 *   - automatically sends the login cookie
 *   - redirects to the login page on 401 (not logged in)
 *   - throws an ApiError with field errors on failure (for forms)
 */

/** Error object with HTTP status and optional field errors { field: "message" } */
class ApiError extends Error {
  constructor(message, status, fieldErrors = {}) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

/**
 * Performs an API call.
 * @param {string} path   e.g. "/accounts" (the /api prefix is added)
 * @param {object} [options] { method, body, redirectOn401 }
 * @returns {Promise<any>} the server's JSON response
 */
async function api(path, { method = 'GET', body, redirectOn401 = true } = {}) {
  let response;
  try {
    response = await fetch('/api' + path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    // Network error (server not reachable)
    throw new ApiError('Server not reachable. Please try again later.', 0);
  }

  // Not logged in -> go to login page and remember the current page,
  // so the user comes back here after logging in
  if (response.status === 401 && redirectOn401) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = '/login?next=' + next;
    throw new ApiError('Please log in.', 401);
  }

  // Empty response (e.g. 204 after DELETE)
  if (response.status === 204) return null;

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data.error || 'Unknown error', response.status, data.errors || {});
  }
  return data;
}

// Make globally available (no build step, so no ES modules needed)
window.api = api;
window.ApiError = ApiError;
