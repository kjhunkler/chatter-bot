import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';

const lifetime = 30 * 24 * 60 * 60 * 1000;
const sameOrigin = req => req.get('X-Chatter-Request') === 'same-origin';
const bearer = req => req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
const digest = token => createHash('sha256').update(token).digest('hex');
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function cookieOptions(req) {
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(req.hostname);
  return { httpOnly: true, sameSite: 'lax', secure: !loopback || req.secure, path: '/' };
}

const cookieName = options => options.secure ? '__Host-chatter-session' : 'chatter-local-session';

function sessionHash(req, options) {
  const name = `${cookieName(options)}=`;
  const value = req.get('Cookie')?.split(';').map(field => field.trim()).find(field => field.startsWith(name))?.slice(name.length);
  return typeof value === 'string' && tokenPattern.test(value) ? digest(value) : '';
}

export function browserSessions({ rows, reduce, verifyGoogle }) {
  const auth = Router();

  async function current(req, options) {
    const hash = sessionHash(req, options);
    if (!hash) return null;
    const [record] = await rows(`SELECT user_id, name FROM browser_session WHERE token_hash = '${hash}' AND expires_at > ${Date.now()}`);
    return record ? { id: record[0], name: record[1] } : null;
  }

  auth.get('/session', async (req, res) => {
    res.json({ signedIn: Boolean(await current(req, cookieOptions(req))) });
  });

  auth.post('/session', async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Open Chatter to sign in.' });
    const idToken = bearer(req);
    const user = idToken && await verifyGoogle(idToken);
    if (!user) return res.status(401).json({ error: 'Please sign in with Google again.' });

    const options = cookieOptions(req);
    const token = randomBytes(32).toString('base64url');
    await reduce('create_browser_session', [digest(token), user.id, user.name, Date.now() + lifetime, sessionHash(req, options)]);
    res.cookie(cookieName(options), token, { ...options, maxAge: lifetime });
    res.json({ signedIn: true });
  });

  auth.delete('/session', async (req, res) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Open Chatter to sign out.' });
    const options = cookieOptions(req);
    const hash = sessionHash(req, options);
    if (hash) await reduce('revoke_browser_session', [hash]);
    res.clearCookie(cookieName(options), options);
    res.json({ signedIn: false });
  });

  async function authenticate(req, res, next) {
    const idToken = bearer(req);
    if (idToken) {
      req.user = await verifyGoogle(idToken);
    } else {
      if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req)) {
        return res.status(403).json({ error: 'Open Chatter to make this change.' });
      }
      req.user = await current(req, cookieOptions(req));
    }
    if (!req.user) return res.status(401).json({ error: 'Please sign in with Google again.' });
    next();
  }

  return { auth, authenticate };
}
