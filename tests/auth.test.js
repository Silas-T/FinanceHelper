/**
 * tests/auth.test.js
 * ------------------
 * End-to-end tests for the auth API (sign-up, login, logout, /me).
 *
 * The real server is started with its own temporary SQLite file
 * (see helpers/testServer.js). Run with: npm test
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/testServer');

let server;
// Shortcut so the tests below can call request(...) directly
const request = (...args) => server.request(...args);

before(async () => {
  server = await startTestServer();
});

after(() => server.stop());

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
