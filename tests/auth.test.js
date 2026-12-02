/**
 * tests/auth.test.js
 * ------------------
 * End-to-end tests for the auth API (sign-up, login, logout, /me).
 *
 * The test starts the real server as a child process with its own temporary
 * SQLite file, so it never touches data/finance.db. Run with: npm test
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3100 + Math.floor(Math.random() * 800);
const BASE = `http://localhost:${PORT}/api`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'financehelper-test-'));
let server;

/** Small helper: JSON request, returns { status, body, cookie } */
async function request(method, url, { body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  const setCookie = res.headers.get('set-cookie');
  return {
    status: res.status,
    body: text ? JSON.parse(text) : null,
    // Only the "name=value" part is needed to send the cookie back
    cookie: setCookie ? setCookie.split(';')[0] : null,
    rawCookie: setCookie,
  };
}

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: `file:${path.join(tmpDir, 'test.db')}`,
      JWT_SECRET: 'test-secret',
      NODE_ENV: 'test',
    },
    stdio: 'ignore',
  });
  // Wait until the health check answers (max. ~10 s)
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      /* server not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server did not start');
});

after(() => {
  server.kill();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const validUser = {
  display_name: 'Test User',
  email: 'Test.User@Example.com',
  password: 'secret123',
  password_confirm: 'secret123',
  income_bracket: '2600_3600',
};

test('income brackets are public', async () => {
  const res = await request('GET', '/auth/income-brackets');
  assert.equal(res.status, 200);
  assert.ok(res.body.some((b) => b.value === '2600_3600'));
});

test('sign-up with empty body returns an error for every field', async () => {
  const res = await request('POST', '/auth/register', { body: {} });
  assert.equal(res.status, 400);
  assert.ok(res.body.errors.display_name);
  assert.ok(res.body.errors.email);
  assert.ok(res.body.errors.password);
});

test('sign-up rejects weak passwords, mismatches and unknown brackets', async () => {
  const res = await request('POST', '/auth/register', {
    body: { ...validUser, password: 'short', password_confirm: 'other', income_bracket: 'rich' },
  });
  assert.equal(res.status, 400);
  assert.ok(res.body.errors.password);
  assert.ok(res.body.errors.password_confirm);
  assert.ok(res.body.errors.income_bracket);
});

test('invalid JSON returns 400 instead of crashing', async () => {
  const res = await request('POST', '/auth/register', { body: '{broken' });
  assert.equal(res.status, 400);
});

test('sign-up creates the user, logs in and never returns the hash', async () => {
  const res = await request('POST', '/auth/register', { body: validUser });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.email, 'test.user@example.com'); // stored in lower case
  assert.equal(res.body.user.password_hash, undefined);
  assert.ok(res.cookie, 'login cookie is set');
  assert.match(res.rawCookie, /HttpOnly/i);

  const me = await request('GET', '/auth/me', { cookie: res.cookie });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.display_name, 'Test User');
});

test('sign-up with an existing email is rejected (case-insensitive)', async () => {
  const res = await request('POST', '/auth/register', {
    body: { ...validUser, email: 'TEST.USER@example.com' },
  });
  assert.equal(res.status, 400);
  assert.ok(res.body.errors.email);
});

test('login with wrong password or unknown email gives the same message', async () => {
  const wrongPassword = await request('POST', '/auth/login', {
    body: { email: validUser.email, password: 'wrongpass1' },
  });
  const unknownEmail = await request('POST', '/auth/login', {
    body: { email: 'nobody@example.com', password: 'secret123' },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.equal(wrongPassword.body.error, unknownEmail.body.error);
});

test('login with empty fields returns field errors', async () => {
  const res = await request('POST', '/auth/login', { body: { email: '', password: '' } });
  assert.equal(res.status, 400);
  assert.ok(res.body.errors.email);
  assert.ok(res.body.errors.password);
});

test('login, /me and logout work together', async () => {
  const login = await request('POST', '/auth/login', {
    body: { email: 'test.user@example.com', password: 'secret123' },
  });
  assert.equal(login.status, 200);
  assert.ok(login.cookie);

  const logout = await request('POST', '/auth/logout', { cookie: login.cookie });
  assert.equal(logout.status, 204);
  // The server tells the browser to delete the cookie (empty value)
  assert.match(logout.rawCookie, /fh_token=;/);
});

test('/me without or with a forged cookie returns 401', async () => {
  const none = await request('GET', '/auth/me');
  assert.equal(none.status, 401);
  const forged = await request('GET', '/auth/me', { cookie: 'fh_token=abc.def.ghi' });
  assert.equal(forged.status, 401);
});
