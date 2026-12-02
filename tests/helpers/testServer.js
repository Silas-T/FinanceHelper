/**
 * tests/helpers/testServer.js
 * ---------------------------
 * Shared helper for the API tests.
 *
 * startTestServer() starts the real server (server.js) as a child process with
 * its own temporary SQLite file, so tests never touch data/finance.db.
 * It returns a small request() function and a stop() function.
 *
 * This file is not a test itself: "node --test" only runs files whose name
 * ends with .test.js.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Starts a server on a random port and waits until /api/health answers.
 * @returns {Promise<{ request: Function, stop: Function, base: string, dbUrl: string }>}
 *   dbUrl lets a test write rows directly (e.g. transactions before their API exists)
 */
async function startTestServer() {
  const port = 3100 + Math.floor(Math.random() * 5000);
  const base = `http://localhost:${port}/api`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'financehelper-test-'));
  const dbUrl = `file:${path.join(tmpDir, 'test.db')}`;

  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..', '..'),
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: dbUrl,
      JWT_SECRET: 'test-secret',
      NODE_ENV: 'test',
    },
    stdio: 'ignore',
  });

  /**
   * JSON request against the test server.
   * @returns {Promise<{ status, body, cookie, rawCookie }>}
   *   cookie = only the "name=value" part, ready to send back
   */
  async function request(method, url, { body, cookie } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + url, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    const setCookie = res.headers.get('set-cookie');
    return {
      status: res.status,
      body: text ? JSON.parse(text) : null,
      cookie: setCookie ? setCookie.split(';')[0] : null,
      rawCookie: setCookie,
    };
  }

  function stop() {
    child.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Wait until the health check answers (max. ~10 s)
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return { request, stop, base, dbUrl };
    } catch {
      /* server not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  stop();
  throw new Error('Test server did not start');
}

/**
 * Registers a new user and returns the login cookie.
 * Each call needs a different email.
 */
async function registerUser(request, email, name = 'Test User') {
  const res = await request('POST', '/auth/register', {
    body: { display_name: name, email, password: 'secret123', password_confirm: 'secret123' },
  });
  if (res.status !== 201) throw new Error(`Sign-up failed: ${JSON.stringify(res.body)}`);
  return res.cookie;
}

module.exports = { startTestServer, registerUser };
