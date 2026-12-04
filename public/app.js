const $ = id => document.getElementById(id);
const say = message => { $('status').textContent = message; };
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
};
const time = value => new Date(Number(value)).toLocaleString(undefined, {dateStyle:'short', timeStyle:'short'});
const views = {
  inbox: ['Agent inbox', 'Follow private runs and answer your agent from here.'],
  feed: ['Shared feed', 'Messages from everyone in this workspace.'],
  settings: ['Settings', 'Manage CLI pairing and notifications.']
};
const stateLabels = {waiting:'Needs reply', active:'Active', done:'Done'};
const eventLabels = {question:'Agent question', reply:'Your reply', done:'Run completed', status:'Agent update'};
let view = 'inbox', selected = new URL(location.href).searchParams.get('run'), question, poll, registration;
let signedIn = false, authPending = false;
let generation = 0, refreshId = 0;
const rendered = new Map();
function changed(key, data) {
  const signature = JSON.stringify(data);
  if (rendered.get(key) === signature) return false;
  rendered.set(key, signature);
  return true;
}
function restoreFocus(container, key) {
  if (!key) return;
  const button = Array.from(container.querySelectorAll('button')).find(item => item.dataset.key === key);
  button?.focus({preventScroll:true});
}
const config = await fetch('/api/config').then(r => r.json()).catch(() => {
  say('You’re offline. Reconnect to sign in.'); return {missing:[]};
});
if (config.missing?.length) say('Setup needed: ' + config.missing.join(', '));
if ('serviceWorker' in navigator) {
  try { registration = await navigator.serviceWorker.register('/sw.js'); } catch { say('Push notifications are unavailable in this browser.'); }
  navigator.serviceWorker.addEventListener('message', ({data}) => {
    if (data?.type === 'open-run' && typeof data.runId === 'string') selectRun(data.runId);
  });
}
async function api(path, options = {}) {
  const session = generation;
  const response = await fetch('/api/' + path, {...options, headers:{'X-Chatter-Request':'same-origin', 'Content-Type':'application/json'}});
  const data = await response.json().catch(() => ({}));
  if (!signedIn || session !== generation) throw new Error('Session changed.');
  if (!response.ok) {
    if (response.status === 401) {
      const runId = selected;
      logout();
      if (runId) selectRun(runId);
      say('Your session expired. Sign in to continue.');
    }
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}
async function sessionRequest(method = 'GET', credential) {
  const headers = {'X-Chatter-Request':'same-origin'};
  if (credential) headers.Authorization = 'Bearer ' + credential;
  const response = await fetch('/api/auth/session', {method, headers});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Chatter could not check your sign-in.');
  return data.signedIn === true;
}
function clearSecret() {
  $('new-token').value = '';
  $('secret').hidden = true;
}
function clearQuestion() {
  question = undefined;
  $('reply').value = '';
  $('reply-form').hidden = true;
}
function layout() {
  for (const name of Object.keys(views)) $(name).hidden = !signedIn || view !== name;
  for (const button of document.querySelectorAll('[data-view]')) {
    if (button.dataset.view === view) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  $('page-title').textContent = views[view][0];
  $('page-description').textContent = views[view][1];
  document.title = views[view][0] + ' · Chatter';
  $('signin').hidden = signedIn;
  $('signout').hidden = !signedIn;
  $('inbox').classList.toggle('has-selection', Boolean(selected));
  $('back').hidden = !selected;
}
function showView(name) {
  view = name;
  clearSecret();
  say('');
  layout();
  refresh();
}
function selectRun(id, writeUrl = true) {
  if (selected !== id) clearQuestion();
  rendered.delete('detail');
  selected = id;
  if (writeUrl) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('run', id);
    else url.searchParams.delete('run');
    history.replaceState(null, '', url);
  }
  $('run-detail').textContent = id ? 'Loading run…' : 'Select a run to see its timeline.';
  showView('inbox');
}
function logout() {
  rendered.clear();
  signedIn = false; generation++; refreshId++; clearInterval(poll);
  for (const id of ['runs','messages','tokens','run-detail','run-count']) $(id).replaceChildren();
  $('message').value = ''; $('device-label').value = ''; clearQuestion();
  selectRun(null);
  globalThis.google?.accounts.id.disableAutoSelect();
}
function startSession() {
  signedIn = true; generation++; layout(); say('');
  for (const id of ['enable','test','disable']) $(id).disabled = !registration || !config.vapidPublicKey || !('PushManager' in window);
  refresh(); clearInterval(poll); poll = setInterval(refresh,10000);
}
async function restoreSession() {
  if (signedIn || authPending || !config.googleClientId || config.missing?.length) return;
  authPending = true;
  try {
    if (await sessionRequest()) startSession();
  } catch (error) { say(error.message); }
  finally { authPending = false; }
}
function badge(status) { return node('span', stateLabels[status] || status, 'badge ' + status); }
function renderRuns(runs) {
  if (!changed('runs', [selected,runs])) return;
  const focusKey = $('runs').contains(document.activeElement) ? document.activeElement.dataset.key : null;
  $('run-count').textContent = runs.length;
  $('no-runs').hidden = runs.length !== 0;
  $('runs').replaceChildren(...runs.map(run => {
    const button = node('button','','run-row');
    button.dataset.key = run.id;
    if (run.id === selected) button.setAttribute('aria-current','true');
    const meta = node('span','','meta');
    meta.append(badge(run.status), node('time',time(run.updatedAt)));
    button.append(node('strong', run.title || run.id), node('span',run.latestText || '', 'preview'), meta);
    button.onclick = () => {
      selectRun(run.id);
      if (matchMedia('(max-width:759px)').matches) $('back').focus();
    };
    return button;
  }));
  restoreFocus($('runs'), focusKey);
}
function renderDetail({run,events}) {
  if (!changed('detail', [run,events])) return;
  const heading = node('h2',run.title || run.id);
  const meta = node('p',''); meta.append(badge(run.status), node('span',run.id,'meta'));
  const items = events.map(event => {
    const article = node('article','','event');
    article.append(node('strong',eventLabels[event.kind] || 'Update'), node('time',time(event.createdAt)), node('p',event.text || ''));
    if (event.url) {
      try {
        const url = new URL(event.url);
        if (['http:','https:'].includes(url.protocol)) {
          const link = node('a','Open link ↗'); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
          article.append(link);
        }
      } catch {}
    }
    return article;
  });
  $('run-detail').replaceChildren(heading, meta, node('h3','Timeline'), ...items);
  if (question !== run.pendingQuestionId) clearQuestion();
  question = run.pendingQuestionId;
  $('reply-form').hidden = !question;
}
function renderTokens(tokens) {
  if (!changed('tokens',tokens)) return;
  const focusKey = $('tokens').contains(document.activeElement) ? document.activeElement.dataset.key : null;
  $('tokens').replaceChildren(...tokens.map(item => {
    const row = node('div','','token-row');
    const revoke = node('button','Revoke');
    revoke.dataset.key = item.id;
    revoke.setAttribute('aria-label','Revoke token for ' + item.label);
    revoke.onclick = () => action(revoke, async () => {
      await api('agent/tokens/' + encodeURIComponent(item.id), {method:'DELETE'});
      clearSecret(); await refresh(); say('Token revoked.');
    });
    row.append(node('strong',item.label),node('p','Expires ' + time(item.expiresAt),'meta'),revoke);
    return row;
  }));
  restoreFocus($('tokens'), focusKey);
  if (!tokens.length) $('tokens').textContent = 'No CLI tokens yet.';
}
async function refresh() {
  if (!signedIn) return;
  const request = ++refreshId;
  try {
    if (view === 'inbox') {
      const list = await api('agent/runs');
      if (request !== refreshId) return;
      renderRuns(list.runs);
      if (selected) {
        const detail = await api('agent/runs/' + encodeURIComponent(selected));
        if (request === refreshId) renderDetail(detail);
      } else $('run-detail').textContent = 'Select a run to see its timeline.';
    } else if (view === 'feed') {
      const messages = await api('messages');
      if (request !== refreshId) return;
      if (!changed('feed', messages)) return;
      $('messages').replaceChildren(...messages.map(message => {
        const row = node('article','','feed-message');
        row.append(node('strong',message.name), node('time',time(message.createdAt)), node('p',message.text));
        return row;
      }));
      if (!messages.length) $('messages').textContent = 'No shared messages yet.';
    } else {
      const result = await api('agent/tokens');
      if (request === refreshId) renderTokens(result.tokens);
    }
  } catch (error) {
    if (request === refreshId) {
      say(error.message);
      if (view === 'inbox' && selected && $('run-detail').textContent === 'Loading run…') $('run-detail').textContent = 'Run unavailable.';
    }
  }
}
async function action(button, handler) {
  const session = generation;
  button.disabled = true;
  try { await handler(); } catch (error) { if (generation === session) say(error.message); }
  finally { button.disabled = false; }
}
function form(id, handler) {
  $(id).onsubmit = event => {
    event.preventDefault();
    action(event.currentTarget.querySelector('button[type=submit]'), handler);
  };
}
form('reply-form', async () => {
  const runId = selected, questionId = question, text = $('reply').value.trim();
  if (!text || !questionId) return;
  try {
    await api('agent/runs/' + encodeURIComponent(runId) + '/reply', {method:'POST',body:JSON.stringify({questionId,text})});
    if (selected === runId && question === questionId) { rendered.delete('detail'); clearQuestion(); }
    say('Reply sent.');
  } finally { await refresh(); }
});
form('composer', async () => {
  const text = $('message').value.trim();
  if (!text) return;
  await api('messages',{method:'POST',body:JSON.stringify({text})});
  $('message').value = ''; await refresh(); say('Message sent.');
});
form('pair-form', async () => {
  const label = $('device-label').value.trim();
  if (!label) return;
  clearSecret();
  const item = await api('agent/tokens',{method:'POST',body:JSON.stringify({label})});
  if (view === 'settings') {
    $('new-token').value = item.token; $('secret').hidden = false; $('device-label').value = '';
  }
  await refresh();
});
$('copy-token').onclick = async () => {
  try { await navigator.clipboard.writeText($('new-token').value); say('Token copied.'); }
  catch { $('new-token').select(); say('Use your device’s copy command.'); }
};
$('dismiss-token').onclick = clearSecret;
$('signout').onclick = () => action($('signout'), async () => {
  await sessionRequest('DELETE');
  logout();
});
$('back').onclick = () => {
  const previous = selected;
  selectRun(null);
  restoreFocus($('runs'), previous);
};
$('pair-shortcut').onclick = () => showView('settings');
for (const button of document.querySelectorAll('[data-view]')) button.onclick = () => showView(button.dataset.view);
layout();
await restoreSession();
const googleTimer = setInterval(() => {
  if (!globalThis.google || !config.googleClientId) return;
  clearInterval(googleTimer);
  google.accounts.id.initialize({client_id:config.googleClientId, callback:async response => {
    if (authPending || signedIn || !response.credential) return;
    authPending = true;
    try {
      if (await sessionRequest('POST', response.credential)) startSession();
    } catch (error) { say(error.message); }
    finally { authPending = false; }
  }});
  $('signin-help').hidden = true;
  google.accounts.id.renderButton($('google'), {theme:'outline',size:'large'});
}, 200);
if (!config.googleClientId) {
  clearInterval(googleTimer);
  $('signin-help').textContent = 'Google sign-in is unavailable.';
} else {
  setTimeout(() => {
    if (!$('signin-help').hidden) $('signin-help').textContent = 'Google sign-in is taking longer than usual. Check your connection and reload.';
  }, 10000);
}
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
window.addEventListener('online', () => { if (signedIn) refresh(); else restoreSession(); });
