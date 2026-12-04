import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import express from 'express';
import { agentRoutes } from '../agent.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const owner = digest('agent-owner');
const otherOwner = digest('other-owner');
const accessToken = `cht_${randomBytes(32).toString('base64url')}`;
const tokenId = randomUUID();
const questionId = randomUUID();
const run = ['checkout', 'Checkout', 'waiting', Date.now(), 'Can I continue?', questionId, 1];
const question = [questionId, 'question', 'Can I continue?', Date.now(), '', '', 1, 'internal-attempt'];
const seen = [];
const routes = agentRoutes({
  async rows(query) {
    seen.push(query);
    if (query.includes(`token_hash = '${digest(accessToken)}'`)) return [[otherOwner, tokenId, 'other-owner', Date.now() + 60000]];
    if (query.includes(`run_key = '${owner}:checkout'`)) return query.includes('agent_event') ? [question] : [run];
    if (query.includes(`event_key = '${owner}:checkout:${questionId}'`)) return [question];
    return [];
  },
  async reduce() { assert.fail('Read requests must not mutate data'); },
  async notifyQuestion() { assert.fail('Read requests must not send push notifications'); },
});

const app = express();
app.use('/phone', (req, res, next) => { req.user = { id: req.get('x-test-user') }; next(); }, routes.phone);
app.use('/cli', routes.cli);
const server = app.listen(0, '127.0.0.1');
after(() => server.close());
await once(server, 'listening');
const request = (path, headers) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers });

test('a phone account can only read runs in its own inbox', async () => {
  const valid = await request('/phone/runs/checkout', { 'x-test-user': 'agent-owner' });
  assert.equal(valid.status, 200);
  const { run: detail, events } = await valid.json();
  assert.equal(detail.pendingQuestionId, questionId);
  assert.equal(events[0].notificationAttempt, undefined);
  const forbidden = await request('/phone/runs/checkout', { 'x-test-user': 'other-owner' });
  assert.equal(forbidden.status, 404);
});

test('CLI rejects missing credentials and scopes reply lookup to the paired account', async () => {
  const signedOut = await request(`/cli/runs/checkout/replies/${questionId}`);
  assert.equal(signedOut.status, 401);
  const otherDevice = await request(`/cli/runs/checkout/replies/${questionId}`, { Authorization: `Bearer ${accessToken}` });
  assert.equal(otherDevice.status, 404);
  assert.ok(seen.some(query => query.includes(`event_key = '${otherOwner}:checkout:${questionId}'`)));
  assert.ok(seen.every(query => !query.includes(accessToken)));
});
