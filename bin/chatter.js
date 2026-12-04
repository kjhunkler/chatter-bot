#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const defaultOrigin = 'https://chatter-bot-t4di.onrender.com';
const configRoot = process.platform === 'win32'
  ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
const configPath = process.env.CHATTER_CONFIG || join(configRoot, 'chatter', 'config.json');
const tokenPattern = /^cht_[A-Za-z0-9_-]{43}$/;
const runIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const usage = `Chatter agent bridge

  chatter pair [--url <origin>]                 Save a token from Chatter → Settings
  chatter status --run <id> [--title <name>] <text>
  chatter ask --run <id> [--wait] [--timeout <seconds>] <question>
  chatter wait --run <id> --question <uuid> [--timeout <seconds>]
  chatter done --run <id> [--link <https-url>] <summary>
  chatter unpair                                Remove the local token

Use --event-id <uuid> to safely retry a status, question, or completion.
Use CHATTER_TOKEN and CHATTER_URL for unattended work. Waiting prints only the reply on stdout.`;

class RequestError extends Error {
  constructor(message, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

function serverOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Use a valid Chatter server origin.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) throw new Error('Use an HTTPS origin such as https://chatter-bot-t4di.onrender.com.');
  return url.origin;
}

async function loadConfig() {
  try { return JSON.parse(await readFile(configPath, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Could not read the pairing configuration. Run chatter pair again.');
  }
}

async function saveConfig(config) {
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
  const temporary = `${configPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(config) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, configPath);
  } finally { await rm(temporary, { force: true }); }
}

async function readToken() {
  if (process.env.CHATTER_TOKEN) return process.env.CHATTER_TOKEN;
  if (!process.stdin.isTTY) {
    const chunks = [];
    let length = 0;
    for await (const chunk of process.stdin) {
      length += chunk.length;
      if (length > 256) throw new Error('Pass one Chatter CLI token on stdin.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8').trim();
  }
  process.stderr.write('Paste the CLI token from Chatter Settings, then press Enter: ');
  const silentOutput = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const input = createInterface({ input: process.stdin, output: silentOutput, terminal: true });
  try {
    return await new Promise((resolve, reject) => {
      input.once('close', () => reject(new Error('Pairing cancelled.')));
      input.on('SIGINT', () => input.close());
      input.question('', value => resolve(value.trim()));
    });
  } finally {
    input.close();
    process.stderr.write('\n');
  }
}

async function request(origin, token, route, body, timeout = 20000) {
  let response;
  try {
    response = await fetch(`${origin}/api/agent-cli${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeout),
    });
  } catch { throw new RequestError('Could not connect to Chatter.', true); }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new RequestError(result?.error || `Chatter returned HTTP ${response.status}.`, response.status === 429 || response.status >= 500);
  }
  return result;
}

async function retryRequest(makeRequest) {
  for (const wait of [1200, 2500, 0]) {
    try { return await makeRequest(); }
    catch (error) {
      if (!error.retryable || !wait) throw error;
      await sleep(wait);
    }
  }
}

async function waitForReply(origin, token, runId, questionId, timeout) {
  const deadline = Date.now() + timeout * 1000;
  const route = `/runs/${runId}/replies/${questionId}`;
  while (Date.now() < deadline) {
    try {
      const remaining = Math.max(1, Math.min(15000, deadline - Date.now()));
      const result = await request(origin, token, route, undefined, remaining);
      if (result.event) {
        console.log(result.event.text);
        return;
      }
    } catch (error) { if (!error.retryable) throw error; }
    await sleep(Math.max(0, Math.min(5000, deadline - Date.now())));
  }
  console.error(`Timed out. The question is still in Chatter. Resume with: chatter wait --run ${runId} --question ${questionId}`);
  process.exitCode = 2;
}

async function main() {
  const { positionals: [command, ...words], values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' }, url: { type: 'string' }, run: { type: 'string' },
      title: { type: 'string' }, link: { type: 'string' }, wait: { type: 'boolean' },
      timeout: { type: 'string' }, question: { type: 'string' }, 'event-id': { type: 'string' },
    },
  });
  if (!command || command === 'help' || values.help) { console.log(usage); return; }
  if (!['pair', 'unpair', 'status', 'ask', 'wait', 'done'].includes(command)) {
    throw new Error(`Unknown command ${command}. Run chatter --help.`);
  }
  if (command === 'unpair') {
    await rm(configPath, { force: true });
    console.log('Local pairing removed. Revoke the token in Chatter Settings if it should stop working everywhere.');
    return;
  }
  const config = await loadConfig();
  const origin = serverOrigin(values.url || process.env.CHATTER_URL || config.origin || defaultOrigin);
  if (command === 'pair') {
    const token = await readToken();
    if (!tokenPattern.test(token)) throw new Error('Paste a valid Chatter CLI token.');
    await retryRequest(() => request(origin, token, '/session'));
    await saveConfig({ origin, token });
    console.log(`Paired with ${origin}`);
    return;
  }
  const token = process.env.CHATTER_TOKEN || (config.origin === origin ? config.token : undefined);
  if (!tokenPattern.test(token ?? '')) throw new Error('Run chatter pair for this server or set CHATTER_TOKEN.');
  const runId = values.run ?? '';
  if (!runIdPattern.test(runId)) throw new Error('Use --run with up to 64 letters, numbers, hyphens, or underscores.');
  const timeout = Number(values.timeout ?? 900);
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 86400) throw new Error('Set --timeout to a number of seconds from 1 to 86400.');
  if (command === 'wait') {
    if (!uuidPattern.test(values.question ?? '')) throw new Error('Pass the question UUID with --question.');
    await waitForReply(origin, token, runId, values.question, timeout);
    return;
  }
  const text = words.join(' ').trim();
  if (!text || text.length > 2000) throw new Error('Write an update of up to 2,000 characters.');
  const kind = command === 'ask' ? 'question' : command;
  const eventId = values['event-id'] || randomUUID();
  if (!uuidPattern.test(eventId)) throw new Error('Set --event-id to a UUID.');
  const args = { eventId, kind, text, title: values.title, url: values.link };
  let result;
  try {
    result = await retryRequest(() => request(origin, token, `/runs/${runId}/events`, args));
  } catch (error) {
    if (error.retryable) console.error(`Delivery could not be confirmed. Retry with --event-id ${eventId}.`);
    throw error;
  }
  const link = `${origin}/?run=${encodeURIComponent(runId)}`;
  if (command !== 'ask') { console.log(`Posted to ${link}`); return; }
  console.error(`Question ${result.event.id} posted to ${link}`);
  if (['failed', 'unavailable'].includes(result.notification)) console.error('The question is in the inbox. A push could not be sent.');
  if (values.wait) await waitForReply(origin, token, runId, result.event.id, timeout);
}

try { await main(); }
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
