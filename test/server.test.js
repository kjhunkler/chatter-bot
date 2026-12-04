import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: '3099', GOOGLE_CLIENT_ID: '', SPACETIMEDB_TOKEN: '' }, stdio: 'pipe' });
after(() => child.kill());
await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('error', reject); child.once('exit', code => { if (code) reject(new Error(`Server exited ${code}`)); }); });
const request = path => fetch(`http://localhost:3099${path}`);
test('setup status exposes missing settings, never credentials', async () => {
 const response = await request('/api/config'); const config = await response.json();
 assert.ok(config.missing.includes('GOOGLE_CLIENT_ID')); assert.equal(config.SPACETIMEDB_TOKEN, undefined);
 assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('unconfigured backend fails closed', async () => {
 const response = await request('/api/agent/runs'); assert.equal(response.status, 503);
});
test('installable shell assets are served', async () => {
 const manifest = await (await request('/manifest.webmanifest')).json();
 for (const icon of manifest.icons) assert.equal((await request(icon.src)).status, 200);
 assert.equal((await request('/sw.js')).headers.get('cache-control'), 'no-cache');
 const page = await (await request('/')).text();
 assert.match(page, /Agent inbox/); assert.doesNotMatch(page, /Shared feed/);
});
