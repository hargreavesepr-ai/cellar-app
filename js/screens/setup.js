// First time on a device: ask for the key once, then who is using it.
// Eric does this when he sets up Dad's phone.

import { app, setState } from '../app.js';
import * as store from '../store.js';
import { esc, show, on, go, busyButton, messageBox } from '../ui.js';

let error = '';
let typed = '';   // keeps a wrong key in the box so it can be corrected

export function setupScreen() {
  if (!store.getKey()) return keyStep();
  if (!app.data) return app.refreshing ? loadingStep() : keyStep();
  if (!store.getUser()) return userStep();
  go('#/');
}

function loadingStep() {
  show(`<header class="top-bar"><h1>Loading the cellar list…</h1></header>`);
}

function keyStep() {
  const hasKey = !!store.getKey();
  show(`
    <header class="top-bar"><h1>Welcome to the cellar app</h1></header>
    ${hasKey
      ? `<p>The cellar list couldn't be loaded on this phone yet.</p>`
      : `<p>This phone needs the cellar key once. Eric has it.</p>`}
    <label class="field-label" for="key">Cellar key</label>
    <input id="key" class="search" type="text" autocomplete="off" autocorrect="off"
           autocapitalize="off" spellcheck="false" value="${esc(typed || store.getKey())}">
    ${messageBox(error || (hasKey ? app.refreshError : ''))}
    <button class="btn btn-go js-check">${hasKey ? 'Try again' : 'Check the key'}</button>
  `);
  on('.js-check', async e => {
    const key = document.getElementById('key').value.trim();
    typed = key;
    if (!key) { error = 'Type or paste the key first.'; return keyStep(); }
    const restore = busyButton(e.currentTarget, 'Checking…');
    try {
      setState(await store.fetchState(key));
      store.setKey(key);
      error = '';
      setupScreen();
    } catch (err) {
      restore();
      error = err.kind === 'key' ? 'That key is not right. Check it and try again.' : err.message;
      keyStep();
    }
  });
}

export function userNames() {
  const names = String((app.data && app.data.settings.users) || 'Dad, Eric')
    .split(',').map(s => s.trim()).filter(Boolean);
  return names.length ? names : ['Dad', 'Eric'];
}

function userStep() {
  show(`
    <header class="top-bar"><h1>Who is using this phone?</h1></header>
    <p>Changes will be recorded under this name. You can change it later in Settings.</p>
    <div class="actions">
      ${userNames().map(n => `<button class="btn btn-primary btn-huge" data-user="${esc(n)}">${esc(n)}</button>`).join('')}
    </div>
  `);
  on('[data-user]', e => {
    store.setUser(e.currentTarget.dataset.user);
    go('#/');
  });
}
