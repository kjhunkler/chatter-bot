import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';

const runIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const tokenPattern = /^cht_[A-Za-z0-9_-]{43}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const clean = value => typeof value === 'string' ? value.trim() : '';
const runColumns = 'id, title, status, updated_at, latest_text, pending_question_id, last_event_sequence';
const eventColumns = 'id, kind, text, created_at, reply_to, url, sequence, notification_attempt';
const tokenColumns = 'id, label, created_at, expires_at';

function publicRun([id, title, status, updatedAt, latestText, pendingQuestionId]) {
  return { id, title, status, updatedAt, latestText, pendingQuestionId: pendingQuestionId || null };
}

function publicEvent([id, kind, text, createdAt, replyTo, url]) {
  return { id, kind, text, createdAt, replyTo: replyTo || null, url: url || null };
}

function publicToken([id, label, createdAt, expiresAt]) {
  return { id, label, createdAt, expiresAt };
}

function httpsLink(value) {
  if (!value || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

const reducerErrors = {
  agent_token_limit: [409, 'Revoke a CLI token before creating another.'],
  agent_token_invalid: [401, 'This CLI token has expired or was revoked. Pair again.'],
  agent_event_reused: [409, 'This event ID already belongs to a different update.'],
  agent_run_done: [409, 'This run is finished. Use a new run ID.'],
  agent_question_pending: [409, 'This run is already waiting for an answer.'],
  agent_run_missing: [404, 'Run not found.'],
  agent_already_answered: [409, 'This question already has an answer.'],
  agent_question_stale: [409, 'This question is no longer waiting for an answer.'],
};

export function agentRoutes({ rows, reduce, notifyQuestion }) {
  const phone = Router();
  const cli = Router();
  const findEvent = async eventKey => (await rows(`SELECT ${eventColumns} FROM agent_event WHERE event_key = '${eventKey}'`))[0];

  async function mutate(res, reducer, args) {
    try {
      await reduce(reducer, args);
      return true;
    } catch (error) {
      const code = typeof error.details === 'string' && Object.keys(reducerErrors).find(key => error.details.includes(key));
      if (!code) throw error;
      const [status, message] = reducerErrors[code];
      res.status(status).json({ error: message });
      return false;
    }
  }

  for (const router of [phone, cli]) {
    router.param('runId', (req, res, next, id) => {
      if (!runIdPattern.test(id)) return res.status(400).json({ error: 'Use a run ID of up to 64 letters, numbers, hyphens, or underscores.' });
      req.runKey = `${req.agentOwner}:${id}`;
      next();
    });
  }

  phone.use((req, res, next) => {
    req.agentOwner = digest(req.user.id);
    next();
  });

  phone.get('/runs', async (req, res) => {
    const runs = await rows(`SELECT ${runColumns} FROM agent_run WHERE owner = '${req.agentOwner}'`);
    runs.sort((a, b) => b[6] - a[6]);
    res.json({ runs: runs.slice(0, 100).map(publicRun) });
  });

  phone.get('/runs/:runId', async (req, res) => {
    const [run] = await rows(`SELECT ${runColumns} FROM agent_run WHERE run_key = '${req.runKey}'`);
    if (!run) return res.status(404).json({ error: 'Run not found.' });
    const events = await rows(`SELECT ${eventColumns} FROM agent_event WHERE run_key = '${req.runKey}' AND sequence <= ${run[6]}`);
    events.sort((a, b) => a[6] - b[6]);
    const recent = events.slice(-200);
    if (run[5] && !recent.some(event => event[0] === run[5])) {
      const pending = events.find(event => event[0] === run[5]);
      if (pending) recent.unshift(pending);
    }
    res.json({ run: publicRun(run), events: recent.map(publicEvent) });
  });

  phone.post('/runs/:runId/reply', async (req, res) => {
    const { questionId } = req.body ?? {};
    const text = clean(req.body?.text);
    if (typeof questionId !== 'string' || !uuidPattern.test(questionId) || !text || text.length > 2000) {
      return res.status(400).json({ error: 'Choose a pending question and write an answer of up to 2,000 characters.' });
    }
    if (!await mutate(res, 'reply_to_agent', [req.agentOwner, req.params.runId, questionId, text])) return;
    res.json({ event: publicEvent(await findEvent(`${req.runKey}:reply-${questionId}`)) });
  });

  phone.get('/tokens', async (req, res) => {
    const tokens = await rows(`SELECT ${tokenColumns} FROM agent_token WHERE owner = '${req.agentOwner}' AND expires_at > ${Date.now()}`);
    tokens.sort((a, b) => b[2] - a[2]);
    res.json({ tokens: tokens.map(publicToken) });
  });

  phone.post('/tokens', async (req, res) => {
    const label = clean(req.body?.label);
    if (!label || label.length > 80) return res.status(400).json({ error: 'Enter a device or workspace name of up to 80 characters.' });
    const id = randomUUID();
    const token = `cht_${randomBytes(32).toString('base64url')}`;
    if (!await mutate(res, 'create_agent_token', [req.agentOwner, req.user.id, id, digest(token), label])) return;
    const [record] = await rows(`SELECT ${tokenColumns} FROM agent_token WHERE id = '${id}' AND owner = '${req.agentOwner}'`);
    res.status(201).json({ ...publicToken(record), token });
  });

  phone.delete('/tokens/:tokenId', async (req, res) => {
    if (!uuidPattern.test(req.params.tokenId)) return res.status(400).json({ error: 'Invalid CLI token ID.' });
    await reduce('revoke_agent_token', [req.agentOwner, req.params.tokenId]);
    res.json({ ok: true });
  });

  cli.use(rateLimit({ windowMs: 60000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
  cli.use(async (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (token && tokenPattern.test(token)) {
      const [record] = await rows(`SELECT owner, id, user_id, expires_at FROM agent_token WHERE token_hash = '${digest(token)}'`);
      if (record && record[3] > Date.now()) {
        [req.agentOwner, req.agentTokenId, req.agentUserId] = record;
        return next();
      }
    }
    res.status(401).json({ error: 'This CLI token is invalid, expired, or revoked. Pair again.' });
  });

  cli.get('/session', (req, res) => res.json({ ok: true }));

  cli.post('/runs/:runId/events', async (req, res) => {
    const { eventId, kind } = req.body ?? {};
    const text = clean(req.body?.text);
    const title = clean(req.body?.title);
    const rawUrl = clean(req.body?.url);
    const url = httpsLink(rawUrl);
    if (typeof eventId !== 'string' || !uuidPattern.test(eventId) || !['status', 'question', 'done'].includes(kind)
      || !text || text.length > 2000 || title.length > 100 || (rawUrl && !url)) {
      return res.status(400).json({ error: 'Provide a valid event ID, up to 2,000 characters of text, and an HTTPS link if needed.' });
    }
    const attempt = kind === 'question' ? randomUUID() : '';
    const args = [req.agentOwner, req.agentTokenId, req.params.runId, eventId, kind, text, title, url, attempt];
    if (!await mutate(res, 'post_agent_event', args)) return;
    const result = await findEvent(`${req.runKey}:${eventId}`);
    let notification = 'none';
    if (attempt) {
      notification = result[7] === attempt ? await notifyQuestion(req.agentUserId, req.params.runId) : 'already-posted';
    }
    res.status(201).json({ event: publicEvent(result), notification });
  });

  cli.get('/runs/:runId/replies/:questionId', async (req, res) => {
    const { questionId } = req.params;
    if (!uuidPattern.test(questionId)) return res.status(400).json({ error: 'Invalid question ID.' });
    const question = await findEvent(`${req.runKey}:${questionId}`);
    if (question?.[1] !== 'question') return res.status(404).json({ error: 'Question not found.' });
    const reply = await findEvent(`${req.runKey}:reply-${questionId}`);
    res.json({ event: reply ? publicEvent(reply) : null });
  });

  return { phone, cli };
}
