// Talking to the Apps Script API, and remembering things on this device.
// Everything kept on the device lives in localStorage under names starting "cellar.".

import { API_URL } from './config.js';

const KEYS = {
  key: 'cellar.key',
  user: 'cellar.user',
  state: 'cellar.state',
  savedAt: 'cellar.savedAt',
  textSize: 'cellar.textSize',
};

// ---------- Things remembered on this device ----------

export const getKey = () => localStorage.getItem(KEYS.key) || '';
export const setKey = key => localStorage.setItem(KEYS.key, key.trim());

export const getUser = () => localStorage.getItem(KEYS.user) || '';
export const setUser = user => localStorage.setItem(KEYS.user, user);

/** Text size for this device: 'smallest', 'smaller', 'standard', 'larger' or 'largest'. */
export const getTextSize = () => localStorage.getItem(KEYS.textSize) || 'standard';
export function setTextSize(size) {
  localStorage.setItem(KEYS.textSize, size);
  applyTextSize();
}
export function applyTextSize() {
  document.documentElement.dataset.textSize = getTextSize();
}

/** The last list the server sent, so the app opens instantly. */
export function cachedState() {
  try {
    return JSON.parse(localStorage.getItem(KEYS.state) || 'null');
  } catch {
    return null;
  }
}

export function savedAt() {
  const t = localStorage.getItem(KEYS.savedAt);
  return t ? new Date(t) : null;
}

function saveState(state) {
  localStorage.setItem(KEYS.state, JSON.stringify(state));
  localStorage.setItem(KEYS.savedAt, new Date().toISOString());
}

// ---------- Drinking history (Phase 5) ----------

/**
 * Every bottle drunk or given away, from the server, kept on the device too.
 * Returns { drinks, error }: if the server can't be reached, the last copy and a sentence.
 */
export async function fetchDrinks() {
  const cached = (() => { try { return JSON.parse(localStorage.getItem('cellar.drinks') || 'null'); } catch { return null; } })();
  try {
    const data = await request(`${API_URL}?action=drinks&key=${encodeURIComponent(getKey())}`, undefined, false);
    localStorage.setItem('cellar.drinks', JSON.stringify(data.drinks));
    return { drinks: data.drinks, error: '' };
  } catch (err) {
    const error = /Unknown action/.test(err.message)
      ? 'This needs the latest Apps Script. Ask Eric to update it.'
      : err.message;
    return { drinks: cached || [], error };
  }
}

export function cachedDrinks() {
  try { return JSON.parse(localStorage.getItem('cellar.drinks') || 'null') || []; } catch { return []; }
}

// ---------- Errors ----------

/**
 * An error with a plain sentence for the screen.
 * kind is 'offline', 'network', 'key' or 'server'.
 */
export class AppError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

// ---------- Talking to the server ----------

/** Fetches the whole list and keeps a copy on the device. */
export async function fetchState(key = getKey()) {
  const url = `${API_URL}?action=state&key=${encodeURIComponent(key)}`;
  const data = await request(url, undefined, false);
  saveState(data.state);
  return data.state;
}

/**
 * Sends one change, e.g. send('drunk', {stock_id: 'S0013', qty: 1}).
 * Returns the server's reply ({log_id, state, …}) and keeps the new state.
 */
export async function send(action, fields) {
  const body = JSON.stringify(Object.assign({ key: getKey(), user: getUser(), action }, fields));
  // No Content-Type header on purpose: plain text avoids an extra "preflight" request
  // that Apps Script can't answer.
  const data = await request(API_URL, { method: 'POST', body }, true);
  saveState(data.state);
  return data;
}

async function request(url, options, isChange) {
  if (!API_URL) {
    throw new AppError('server', 'The app is not set up yet: the web app URL is missing from js/config.js.');
  }
  if (!navigator.onLine) {
    throw new AppError('offline', isChange
      ? 'No internet connection, so nothing was changed. Try again when you have signal.'
      : 'No internet connection. Showing the list as it was last time.');
  }

  let response;
  try {
    response = await fetch(url, Object.assign({ redirect: 'follow' }, options));
  } catch {
    throw new AppError('network', isChange
      ? 'Could not reach the cellar list, so this may not have been saved. Press Refresh and check before trying again.'
      : 'Could not reach the cellar list. Showing it as it was last time.');
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new AppError('network', isChange
      ? 'The cellar list sent back something unexpected, so this may not have been saved. Press Refresh and check.'
      : 'The cellar list sent back something unexpected. Showing it as it was last time.');
  }

  if (!data.ok) {
    throw new AppError(data.error === 'Wrong or missing key.' ? 'key' : 'server', data.error || 'Something went wrong.');
  }
  return data;
}
