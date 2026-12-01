// Settings: who is using this device, and the key. Admin actions arrive in Phase 4.

import { app, setState, refresh } from '../app.js';
import * as store from '../store.js';
import { APP_VERSION } from '../config.js';
import { esc, show, on, topBar, busyButton, messageBox } from '../ui.js';
import { userNames } from './setup.js';

let message = { text: '', kind: 'ok' };
let pinMessage = '';

// [setting, words on the button, size the words are shown at]
const SIZES = [
  ['smallest', 'Smallest', 16],
  ['smaller', 'Smaller', 19],
  ['standard', 'Standard (Dad)', 22],
  ['larger', 'Larger', 25],
  ['largest', 'Largest', 28],
];

export function settingsScreen() {
  const user = store.getUser();
  const size = store.getTextSize();
  show(`
    ${topBar('Settings', '#/menu')}

    <h2>Who is using this ${/iPad/.test(navigator.userAgent) ? 'iPad' : 'phone'}?</h2>
    <div class="actions">
      ${userNames().map(n => `
        <button class="btn btn-choice ${n === user ? 'is-on' : ''}" data-user="${esc(n)}" aria-pressed="${n === user}">
          ${esc(n)}${n === user ? ' ✓ (chosen)' : ''}
        </button>`).join('')}
    </div>

    <h2>Text size</h2>
    <div class="size-options">
      ${SIZES.map(([id, label, px]) => `
        <button class="btn btn-choice ${id === size ? 'is-on' : ''}" data-size="${id}" aria-pressed="${id === size}">
          <span class="size-sample" style="font-size:${px}px">${label}</span>
          <span>${id === size ? '✓ Chosen' : ''}</span>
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

    <h2>Admin (Eric)</h2>
    ${app.adminPin ? `
      <p>Admin is unlocked until the app is closed: <strong>Add a wine</strong> is in the Menu, and
         <strong>Correct a count</strong> is on each wine.</p>
      <div class="actions">
        <a class="btn btn-secondary" href="#/add">Add a wine</a>
        <button class="btn btn-secondary js-lock">Lock admin again</button>
      </div>` : `
      <p class="quiet">For adding wine and correcting counts.</p>
      <label class="field-label" for="pin">Admin PIN</label>
      <input id="pin" class="search" type="password" inputmode="numeric" autocomplete="off">
      ${messageBox(pinMessage, 'error')}
      <button class="btn btn-secondary js-unlock">Unlock admin</button>`}

    <p class="quiet version">App version: ${esc(APP_VERSION)}</p>
  `);

  on('[data-user]', e => {
    store.setUser(e.currentTarget.dataset.user);
    message = { text: '', kind: 'ok' };
    settingsScreen();
  });
  on('[data-size]', e => {
    store.setTextSize(e.currentTarget.dataset.size);
    settingsScreen();
  });
  on('.js-refresh', () => refresh());
  on('.js-lock', () => { app.adminPin = ''; settingsScreen(); });
  on('.js-unlock', async e => {
    const pin = document.getElementById('pin').value.trim();
    if (!pin) { pinMessage = 'Type the PIN first.'; return settingsScreen(); }
    const restore = busyButton(e.currentTarget, 'Checking…');
    try {
      const reply = await store.send('check_pin', { pin });
      setState(reply.state);
      app.adminPin = pin;
      pinMessage = '';
    } catch (err) {
      restore();
      pinMessage = err.message;
    }
    settingsScreen();
  });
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
