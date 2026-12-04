import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { browserSessions } from '../session.js';

test('a remembered browser session restores, rotates, expires and signs out', async t => {
  const stored = new Map();
  const sessions = browserSessions({
    async rows(query) {
      const [, hash, now] = query.match(/token_hash = '([0-9a-f]{64})' AND expires_at > (\d+)/);
      const row = stored.get(hash);
      return row && row.expiresAt > Number(now) ? [[row.user, row.name]] : [];
    },
    async reduce(name, args) {
      if (name === 'create_browser_session') {
        const [hash, user, displayName, expiresAt, previous] = args;
        stored.delete(previous);
        stored.set(hash, { user, name: displayName, expiresAt });
        return;
      }
      assert.equal(name, 'revoke_browser_session');
      stored.delete(args[0]);
    },
    async verifyGoogle(token) { return token === 'valid-google-id' ? { id: 'google-user', name: 'Chatter user' } : null; },
  });
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use('/auth', sessions.auth);
  app.get('/inbox', sessions.authenticate, (req, res) => res.json({ user: req.user.id }));
  app.post('/reply', sessions.authenticate, (req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');

  const request = (path, { method = 'GET', headers } = {}) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { 'X-Forwarded-Proto': 'https', ...headers },
  });
  const browser = { 'X-Chatter-Request': 'same-origin' };
  const google = { Authorization: 'Bearer valid-google-id' };
  const signIn = (cookie) => request('/auth/session', { method: 'POST', headers: { ...browser, ...google, ...(cookie && { Cookie: cookie }) } });
  assert.equal((await request('/auth/session', { method: 'POST', headers: google })).status, 403);
  assert.equal((await request('/auth/session', { method: 'POST', headers: browser })).status, 401);
  assert.deepEqual(await (await request('/auth/session')).json(), { signedIn: false });

  const login = await signIn();
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { signedIn: true });
  const setCookie = login.headers.get('Set-Cookie');
  assert.match(setCookie, /^__Host-chatter-session=/);
  assert.match(setCookie, /; Max-Age=2592000/);
  assert.match(setCookie, /; HttpOnly/);
  assert.match(setCookie, /; Secure/);
  assert.match(setCookie, /; SameSite=Lax/);
  const [cookie] = setCookie.split(';');
  assert.ok(stored.has(createHash('sha256').update(cookie.split('=')[1]).digest('hex')));
  assert.deepEqual(await (await request('/auth/session', { headers: { Cookie: cookie } })).json(), { signedIn: true });
  assert.equal((await request('/inbox', { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await request('/reply', { method: 'POST', headers: { Cookie: cookie } })).status, 403);
  assert.equal((await request('/reply', { method: 'POST', headers: { ...browser, Cookie: cookie } })).status, 200);

  const rotated = (await signIn(cookie)).headers.get('Set-Cookie').split(';')[0];
  assert.notEqual(rotated, cookie);
  assert.equal((await request('/inbox', { headers: { Cookie: cookie } })).status, 401);
  const logout = await request('/auth/session', { method: 'DELETE', headers: { ...browser, Cookie: rotated } });
  assert.match(logout.headers.get('Set-Cookie'), /Expires=Thu, 01 Jan 1970/);
  assert.equal((await request('/inbox', { headers: { Cookie: rotated } })).status, 401);

  const expiring = (await signIn()).headers.get('Set-Cookie').split(';')[0];
  const hash = createHash('sha256').update(expiring.split('=')[1]).digest('hex');
  stored.get(hash).expiresAt = 0;
  assert.deepEqual(await (await request('/auth/session', { headers: { Cookie: expiring } })).json(), { signedIn: false });
});
