// Ratings: every bottle given stars after it was drunk, and every wine rated on its own, newest first,
// with "Best only" (4 and 5 stars) as a quick filter. Tap one to open the wine.

import { app } from '../app.js';
import * as store from '../store.js';
import { wineTitle, wineByline, stars } from '../rules.js';
import { esc, show, on, go, topBar, messageBox } from '../ui.js';

let drinks = null;
let error = '';
let bestOnly = false;

export async function ratingsScreen() {
  draw();
  const reply = await store.fetchDrinks();
  drinks = reply.drinks;
  error = reply.error;
  if (location.hash === '#/ratings') draw();
}

function draw() {
  const list = (drinks || store.cachedDrinks())
    .filter(d => (d.action === 'drunk' || d.action === 'rated') && Number(d.rating) >= 1)
    .filter(d => !bestOnly || Number(d.rating) >= 4)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  const cards = list.map(d => {
    const wine = app.data.winesById[d.wine_id];
    const byline = wine ? wineByline(wine) : '';
    return `
      <button class="card" data-wine="${esc(d.wine_id)}">
        <span class="card-title">${esc(wine ? wineTitle(wine) : d.wine_id)}</span>
        ${byline ? `<span class="card-quiet">${esc(byline)}</span>` : ''}
        <span class="stars-line">${starsHtml(d.rating)}</span>
        <span class="card-quiet">${esc(d.user || '')}, ${esc(day(d.timestamp))}</span>
      </button>`;
  }).join('');

  show(`
    ${topBar('Ratings', '#/menu')}
    ${messageBox(error, 'warn')}
    <div class="segmented" role="group" aria-label="Show">
      <button class="btn ${bestOnly ? '' : 'is-on'}" data-best="0">All ratings</button>
      <button class="btn ${bestOnly ? 'is-on' : ''}" data-best="1">Best only</button>
    </div>
    <div class="cards">
      ${drinks === null && !cards ? '<p class="quiet">Loading…</p>'
        : cards || '<p class="quiet">No ratings yet. Tap the stars after marking a bottle as drunk, or use “Rate this wine” on any wine.</p>'}
    </div>
  `);
  on('[data-best]', e => { bestOnly = e.currentTarget.dataset.best === '1'; draw(); });
  on('[data-wine]', e => go(`#/wine/${e.currentTarget.dataset.wine}`));
}

/** Gold stars followed by the word: "★★★★☆ Very good". */
export function starsHtml(rating) {
  const [s, ...words] = stars(rating).split(' ');
  return `<span class="s">${s}</span> ${esc(words.join(' '))}`;
}

export function day(ts) {
  const d = new Date(ts);
  return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
