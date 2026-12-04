import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import webpush from 'web-push';
import { rateLimit } from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import { agentRoutes } from './agent.js';
const app = express();
const env = process.env;
const google = new OAuth2Client(env.GOOGLE_CLIENT_ID);
const required = ['GOOGLE_CLIENT_ID', 'SPACETIMEDB_URL', 'SPACETIMEDB_DATABASE', 'SPACETIMEDB_TOKEN'];
const missing = required.filter(key => !env[key]);
const pushReady = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'].every(key => env[key]);
if (pushReady) webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use('/api', rateLimit({ windowMs: 60000, limit: 90, skip: req => req.path.startsWith('/agent-cli/') }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
  next();
});
app.get('/api/config', (req, res) => res.json({ googleClientId: env.GOOGLE_CLIENT_ID || '', vapidPublicKey: pushReady ? env.VAPID_PUBLIC_KEY : '', missing }));
app.get('/healthz', (req, res) => res.json({ ok: true }));
function requireSetup(req, res, next) {
  if (missing.length) return res.status(503).json({ error: 'Server setup is incomplete. See the setup guide.' });
  next();
}
async function requireGoogle(req, res, next) {
  try {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) throw new Error('Missing token');
    const ticket = await google.verifyIdToken({ idToken: token, audience: env.GOOGLE_CLIENT_ID });
    const user = ticket.getPayload();
    if (!user?.sub || !user.email_verified) throw new Error('Unverified account');
    req.user = { id: user.sub, name: user.name || 'Member' };
    next();
  } catch { res.status(401).json({ error: 'Please sign in with Google again.' }); }
}
async function db(path, body, type = 'application/json') {
  const url = `${env.SPACETIMEDB_URL.replace(/\/$/, '')}/v1/database/${encodeURIComponent(env.SPACETIMEDB_DATABASE)}/${path}`;
  const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${env.SPACETIMEDB_TOKEN}`, 'Content-Type': type }, body, signal: AbortSignal.timeout(15000) });
  const result = await response.text();
  if (!response.ok) {
    const error = new Error(`Database request failed (${response.status})`);
    error.details = result;
    throw error;
  }
  return result;
}
async function rows(query) {
  const result = JSON.parse(await db('sql', query, 'text/plain'));
  return result[0]?.rows || [];
}
const reduce = (name, args) => db(`call/${name}`, JSON.stringify(args));
async function findPushSubscription(userId) {
  const id = userId.replaceAll("'", "''");
  const [entry] = await rows(`SELECT subscription FROM push_subscription WHERE user_id = '${id}'`);
  return entry?.[0];
}

async function notifyQuestion(userId, runId) {
  if (!pushReady) return 'unavailable';
  try {
    const subscription = await findPushSubscription(userId);
    if (!subscription) return 'unavailable';
    const payload = { title: 'Chatter', body: 'An agent is waiting for your reply.', url: `/?run=${encodeURIComponent(runId)}` };
    await webpush.sendNotification(JSON.parse(subscription), JSON.stringify(payload), { TTL: 300, timeout: 7000 });
    return 'sent';
  } catch (error) {
    console.error('Agent question push failed', error.statusCode || error.code || error.name);
    return 'failed';
  }
}

const agent = agentRoutes({ rows, reduce, notifyQuestion });
app.use('/api/agent-cli', requireSetup, agent.cli);
app.use('/api/agent', requireSetup, requireGoogle, agent.phone);
app.use('/api', requireSetup, requireGoogle);

app.get('/api/messages', async (req, res) => {
  const data = await rows('SELECT * FROM message');
  res.json(data.slice(-100).map(([id, userId, name, text, createdAt]) => ({ id, userId, name, text, createdAt })).reverse());
});
app.post('/api/messages', async (req, res) => {
  const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
  if (typeof text !== 'string' || !text.length || text.length > 1000) return res.status(400).json({ error: 'Write a message between 1 and 1,000 characters.' });
  await reduce('send_message', [req.user.id, req.user.name, text, Date.now().toString()]);
  res.status(201).json({ ok: true });
});
app.post('/api/subscription', async (req, res) => {
  if (!pushReady) return res.status(503).json({ error: 'Push keys have not been configured.' });
  const subscription = req.body;
  // Only accept known push providers: web-push performs server-side network requests.
  let endpoint;
  try { endpoint = new URL(subscription.endpoint); } catch { return res.status(400).json({ error: 'Invalid subscription' }); }
  if (endpoint.protocol !== 'https:' || endpoint.port) return res.status(400).json({ error: 'The push service must use HTTPS on its default port.' });
  if (!subscription.keys?.p256dh || !subscription.keys?.auth) return res.status(400).json({ error: 'The browser did not provide Web Push encryption keys.' });
  const allowed = endpoint.hostname === 'fcm.googleapis.com'
    || endpoint.hostname === 'jmt17.google.com'
    || endpoint.hostname.endsWith('.push.services.mozilla.com')
    || endpoint.hostname.endsWith('.push.apple.com')
    || endpoint.hostname.endsWith('.notify.windows.com');
  if (!allowed) return res.status(400).json({ error: `Unsupported push provider (${endpoint.hostname}).` });
  await reduce('save_subscription', [req.user.id, JSON.stringify(subscription)]);
  res.json({ ok: true });
});
app.delete('/api/subscription', async (req, res) => {
  await reduce('remove_subscription', [req.user.id]);
  res.json({ ok: true });
});
app.post('/api/push/test', rateLimit({ windowMs: 60000, limit: 3 }), async (req, res) => {
  if (!pushReady) return res.status(503).json({ error: 'Push is not configured.' });
  const subscription = await findPushSubscription(req.user.id);
  if (!subscription) return res.status(409).json({ error: 'Enable notifications first.' });
  try {
    await webpush.sendNotification(JSON.parse(subscription), JSON.stringify({ title: 'Hello from Chatter', body: 'Your push notifications are working.', url: '/' }), { TTL: 60 });
    res.json({ ok: true });
  } catch (error) {
    if ([404, 410].includes(error.statusCode)) { await reduce('remove_subscription', [req.user.id]); return res.status(410).json({ error: 'Subscription expired. Enable notifications again.' }); }
    throw error;
  }
});
app.use(express.static(fileURLToPath(new URL('./public', import.meta.url)), { setHeaders(res, path) { if (path.endsWith('sw.js')) res.set('Cache-Control', 'no-cache'); } }));
app.use((error, req, res, next) => { console.error(error.message); res.status(500).json({ error: 'The request failed. Please try again.' }); });
app.listen(Number(env.PORT || 3000), '0.0.0.0', () => console.log('Chatter listening on port', env.PORT || 3000));
