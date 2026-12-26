// The start of the app: keeps the shared state, picks the screen from the address
// (#/find, #/wine/W015 …) and refreshes the list from the server.

import * as store from './store.js';
import { prepare } from './rules.js';
import { go, whenText } from './ui.js';
import { homeScreen } from './screens/home.js';
import { findScreen } from './screens/find.js';
import { bottleScreen } from './screens/bottle.js';
import { doneScreen } from './screens/done.js';
import { menuScreen } from './screens/menu.js';
import { settingsScreen } from './screens/settings.js';
import { setupScreen } from './screens/setup.js';
import { mapScreen } from './screens/map.js';
import { binScreen } from './screens/bin.js';
import { roomScreen } from './screens/room.js';
import { binsScreen } from './screens/bins.js';
import { elsewhereScreen } from './screens/elsewhere.js';
import { historyScreen } from './screens/history.js';
import { addScreen } from './screens/add.js';
import { ratingsScreen } from './screens/ratings.js';
import { yearScreen } from './screens/year.js';
import { printScreen } from './screens/print.js';
import { summaryScreen } from './screens/summary.js';
import { fetchDrinks } from './store.js';

/** Shared by all screens. */
export const app = {
  data: null,          // the cellar list, with look-up tables (see prepare() in rules.js)
  refreshing: false,
  refreshError: '',    // a sentence if the last refresh failed
  last: null,          // the last change made, for the Done screen and Undo
  findQuery: '',       // kept so Back returns to the same search
  homeFilter: 'All',
  mapView: '',         // which wall the map shows
  mapBin: '',          // the bin last tapped on the map
  pick: null,          // set while choosing a bin on the map for "Moved to…"
  roomReturn: null,    // coming back from a flat wall: which one, and a copy of it to morph
  elsewhereQuery: '',  // the search on the Elsewhere screen
  adminPin: '',        // set after the admin PIN is accepted; forgotten when the app closes
};

/** Use a new state from the server (after a refresh or a change). */
export function setState(state) {
  app.data = state ? prepare(state) : null;
  window.dispatchEvent(new Event('cellar-data'));   // lets the 3D room redraw if it's on screen
}

// ---------- Choosing the screen ----------

const routes = [
  [/^#\/?$/,            () => homeScreen()],
  [/^#\/find$/,         () => findScreen()],
  [/^#\/wine\/(\w+)$/,  m => bottleScreen(m[1])],
  [/^#\/done$/,         () => doneScreen()],
  [/^#\/menu$/,         () => menuScreen()],
  [/^#\/settings$/,     () => settingsScreen()],
  [/^#\/setup$/,        () => setupScreen()],
  [/^#\/map$/,          () => mapScreen()],
  [/^#\/room$/,         () => roomScreen()],
  [/^#\/bins$/,         () => binsScreen()],
  [/^#\/elsewhere$/,    () => elsewhereScreen()],
  [/^#\/history$/,      () => historyScreen()],
  [/^#\/add$/,          () => addScreen()],
  [/^#\/ratings$/,      () => ratingsScreen()],
  [/^#\/year$/,         () => yearScreen()],
  [/^#\/print$/,        () => printScreen()],
  [/^#\/summary$/,      () => summaryScreen()],
  [/^#\/bin\/([\w-]+)$/, m => binScreen(m[1])],
];

export function currentRoute() {
  return location.hash || '#/';
}

function render() {
  const hash = currentRoute();
  // Until the key and the user are set, only the setup screen is shown.
  if ((!store.getKey() || !store.getUser() || !app.data) && hash !== '#/setup') {
    go('#/setup');
    return;
  }
  for (const [pattern, screen] of routes) {
    const m = hash.match(pattern);
    if (m) { screen(m); updateStatus(); return; }
  }
  go('#/');
}

// ---------- Refreshing ----------

/** The small "Updated 10:42 today" lines on screens. */
export function updateStatus() {
  const text = app.refreshing ? 'Updating…' : (app.refreshError || whenText(store.savedAt()));
  document.querySelectorAll('.js-status').forEach(el => {
    el.textContent = text;
    el.classList.toggle('status-error', !app.refreshing && !!app.refreshError);
  });
  document.querySelectorAll('.js-refresh').forEach(b => { b.disabled = app.refreshing; });
}

/** Gets the latest list. Only the home screen is redrawn, so nobody loses their place. */
export async function refresh() {
  if (app.refreshing || !store.getKey()) return;
  app.refreshing = true;
  app.refreshError = '';
  updateStatus();
  try {
    setState(await store.fetchState());
    fetchDrinks();     // keeps the device's copy of past ratings fresh (for each wine's "Your ratings")
  } catch (err) {
    app.refreshError = err.message;
    if (err.kind === 'key') {
      app.refreshError = 'The key on this phone is not accepted. Ask Eric to set it again in Settings.';
    }
  } finally {
    app.refreshing = false;
  }
  if (['#/', '#', '#/setup'].includes(currentRoute())) render();
  else updateStatus();
}

// ---------- Starting up ----------

window.addEventListener('hashchange', render);
window.addEventListener('cellar-screen', updateStatus);

// Refresh whenever the app comes back to the front, as well as when it opens.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh();
});

store.applyTextSize();
setState(store.cachedState());
refresh();   // starts loading first, so the screen knows a load is on its way
render();
