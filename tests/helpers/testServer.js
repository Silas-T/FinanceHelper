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
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

/**
 * Asks the operating system for a port that is free right now.
 * (A random number could hit a port that another test file or a running
 * dev server already uses – then the tests would talk to the wrong server.)
 */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Starts a server on a free port and waits until /api/health answers.
 * If the port was taken in the meantime the child exits; then it tries again
 * with a new port.
 * @returns {Promise<{ request: Function, stop: Function, base: string, dbUrl: string }>}
 *   dbUrl lets a test write rows directly (e.g. transactions before their API exists)
 */
async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'financehelper-test-'));
  const dbUrl = `file:${path.join(tmpDir, 'test.db')}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const server = await spawnServer(await freePort(), tmpDir, dbUrl);
    if (server) return server;
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  throw new Error('Test server did not start');
}

/** Starts server.js on `port`; resolves to null if it exits before answering. */
async function spawnServer(port, tmpDir, dbUrl) {
  const base = `http://localhost:${port}/api`;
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

  let exited = false;
  child.on('exit', () => { exited = true; });

  function stop() {
    child.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Wait until OUR server answers the health check (max. ~10 s)
  for (let i = 0; i < 100 && !exited; i++) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok && !exited) return { request, stop, base, dbUrl };
    } catch {
      /* server not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill();
  return null;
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
