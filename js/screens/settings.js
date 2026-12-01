// Settings: who is using this device, and the key. Admin actions arrive in Phase 4.

import { app, setState, refresh } from '../app.js';
import * as store from '../store.js';
import { APP_VERSION } from '../config.js';
import { esc, show, on, topBar, busyButton, messageBox } from '../ui.js';
import { userNames } from './setup.js';

let message = { text: '', kind: 'ok' };

export function settingsScreen() {
  const user = store.getUser();
  show(`
    ${topBar('Settings', '#/menu')}

    <h2>Who is using this ${/iPad/.test(navigator.userAgent) ? 'iPad' : 'phone'}?</h2>
    <div class="actions">
      ${userNames().map(n => `
        <button class="btn btn-choice ${n === user ? 'is-on' : ''}" data-user="${esc(n)}" aria-pressed="${n === user}">
          ${esc(n)}${n === user ? ' ✓ (chosen)' : ''}
        </button>`).join('')}
    </div>

    <h2>The cellar list</h2>
    <div class="status-row">
      <span class="js-status status"></span>
      <button class="btn btn-small js-refresh">Refresh</button>
    </div>

    <h2>Cellar key</h2>
    <p class="quiet">Only change this if Eric asks you to.</p>
    <label class="field-label" for="key">New key</label>
    <input id="key" class="search" type="text" autocomplete="off" autocorrect="off"
           autocapitalize="off" spellcheck="false">
    ${messageBox(message.text, message.kind)}
    <button class="btn btn-secondary js-save-key">Save the new key</button>

    <p class="quiet version">App version: ${esc(APP_VERSION)}</p>
  `);

  on('[data-user]', e => {
    store.setUser(e.currentTarget.dataset.user);
    message = { text: '', kind: 'ok' };
    settingsScreen();
  });
  on('.js-refresh', () => refresh());
  on('.js-save-key', async e => {
    const key = document.getElementById('key').value.trim();
    if (!key) { message = { text: 'Type or paste the new key first.', kind: 'error' }; return settingsScreen(); }
    const restore = busyButton(e.currentTarget, 'Checking…');
    try {
      setState(await store.fetchState(key));
      store.setKey(key);
      app.refreshError = '';
      message = { text: 'The new key works and has been saved.', kind: 'ok' };
    } catch (err) {
      restore();
      message = { text: err.kind === 'key' ? 'That key is not right, so the old one is kept.' : err.message, kind: 'error' };
    }
    settingsScreen();
  });
}
