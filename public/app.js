const $ = id => document.getElementById(id);
let token, poll, registration;
const say = message => { $('status').textContent = message; };
const config = await fetch('/api/config').then(r => r.json()).catch(() => { say('You’re offline. Reconnect to sign in.'); return { missing: [], googleClientId: '', vapidPublicKey: '' }; });
if (config.missing.length) say(`Setup needed: ${config.missing.join(', ')}. See README.md.`);
if ('serviceWorker' in navigator) registration = await navigator.serviceWorker.register('/sw.js');
async function api(path, options = {}) {
  const response = await fetch(`/api/${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
  const data = await response.json();
  if (!response.ok) { if (response.status === 401) logout(); throw new Error(data.error); }
  return data;
}
async function refresh() {
  try {
    const messages = await api('messages');
    $('messages').replaceChildren();
    if (!messages.length) $('messages').textContent = 'No messages yet. Be the first to say hello.';
    for (const message of messages) {
      const article = document.createElement('article');
      const heading = document.createElement('strong'); heading.textContent = message.name;
      const time = document.createElement('time'); time.textContent = new Date(Number(message.createdAt)).toLocaleString();
      const body = document.createElement('p'); body.textContent = message.text;
      article.append(heading, time, body); $('messages').append(article);
    }
    $('connection').textContent = 'Connected';
  } catch (error) { $('connection').textContent = 'Disconnected'; say(error.message); }
}
function logout() {
  token = undefined; clearInterval(poll); $('signin').hidden = false; $('composer').hidden = true; $('account').hidden = true;
  for (const id of ['enable', 'test', 'disable']) $(id).disabled = true;
  $('messages').replaceChildren(); $('connection').textContent = 'Signed out';
  globalThis.google?.accounts.id.disableAutoSelect();
}
$('signout').onclick = logout;
const googleTimer = setInterval(() => {
  if (!globalThis.google || !config.googleClientId) return;
  clearInterval(googleTimer);
  google.accounts.id.initialize({ client_id: config.googleClientId, callback: async response => {
    token = response.credential; $('signin').hidden = true; $('composer').hidden = false; $('account').hidden = false; $('name').textContent = 'Signed in with Google';
    for (const id of ['enable', 'test', 'disable']) $(id).disabled = !config.vapidPublicKey || !('PushManager' in window);
    say('Welcome to Chatter.'); await refresh(); clearInterval(poll); if (token) poll = setInterval(refresh, 10000);
  } });
  google.accounts.id.renderButton($('google'), { theme: 'outline', size: 'large' });
}, 200);
setTimeout(() => clearInterval(googleTimer), 30000);
$('composer').onsubmit = async event => {
  event.preventDefault(); const button = event.target.querySelector('button'); button.disabled = true;
  try { await api('messages', { method: 'POST', body: JSON.stringify({ text: $('message').value }) }); $('message').value = ''; await refresh(); say('Message sent.'); } catch (error) { say(error.message); } finally { button.disabled = false; }
};
$('enable').onclick = async () => {
  try {
    if (!registration) throw new Error('Service worker is unavailable.');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Notifications are blocked. You can change this in browser settings.');
    const ready = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(config.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const subscription = await ready.pushManager.getSubscription() || await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api('subscription', { method: 'POST', body: JSON.stringify(subscription) }); say('Notifications enabled. Send a test to check delivery.');
  } catch (error) { say(error.message); }
};
$('test').onclick = async () => { try { await api('push/test', { method: 'POST' }); say('Test push sent.'); } catch (error) { say(error.message); } };
$('disable').onclick = async () => { try { await api('subscription', { method: 'DELETE' }); const sub = await registration?.pushManager.getSubscription(); await sub?.unsubscribe(); say('Notifications disabled.'); } catch (error) { say(error.message); } };
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); $('install').hidden = false; $('install').onclick = async () => { await event.prompt(); $('install').hidden = true; }; });
window.addEventListener('offline', () => say('You’re offline. Reconnect to read or send messages.'));
