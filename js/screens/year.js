// What we drank this year: totals, month by month, by colour, the most-drunk wines,
// the best-rated ones, and roughly what they cost. Last year is a tap away.

import { app } from '../app.js';
import * as store from '../store.js';
import { wineTitle, bottles } from '../rules.js';
import { starsHtml } from './ratings.js';
import { esc, show, on, go, topBar, messageBox } from '../ui.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let drinks = null;
let error = '';
let year = new Date().getFullYear();

export async function yearScreen() {
  draw();
  const reply = await store.fetchDrinks();
  drinks = reply.drinks;
  error = reply.error;
  if (location.hash === '#/year') draw();
}

function draw() {
  const all = drinks || store.cachedDrinks();
  const thisYear = new Date().getFullYear();
  const years = [...new Set([thisYear, ...all.map(d => new Date(d.timestamp).getFullYear())])]
    .filter(Boolean).sort((a, b) => b - a).slice(0, 3);

  const inYear = all.filter(d => new Date(d.timestamp).getFullYear() === year);
  const drunk = inYear.filter(d => d.action === 'drunk');
  const given = inYear.filter(d => d.action === 'gave_away');
  const count = rows => rows.reduce((t, d) => t + Number(d.qty || 0), 0);
  const wineOf = d => app.data.winesById[d.wine_id];

  // month by month
  const perMonth = MONTHS.map((_, m) => count(drunk.filter(d => new Date(d.timestamp).getMonth() === m)));
  const maxMonth = Math.max(1, ...perMonth);
  const lastMonth = year === thisYear ? new Date().getMonth() : 11;

  // by colour
  const colours = {};
  for (const d of drunk) {
    const c = (wineOf(d) && wineOf(d).colour) || 'Other';
    colours[c] = (colours[c] || 0) + Number(d.qty);
  }

  // most drunk wines
  const perWine = {};
  for (const d of drunk) perWine[d.wine_id] = (perWine[d.wine_id] || 0) + Number(d.qty);
  const top = Object.entries(perWine).sort((a, b) => b[1] - a[1]).slice(0, 5);

  // best rated
  const rated = inYear.filter(d => (d.action === 'drunk' || d.action === 'rated') && Number(d.rating) >= 4)
    .sort((a, b) => Number(b.rating) - Number(a.rating) || new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 5);

  // roughly what they cost (only wines with a price in the Sheet)
  let spent = 0, priced = 0;
  for (const d of drunk) {
    const p = Number(wineOf(d) && wineOf(d).price_per_bottle_gbp);
    if (p > 0) { spent += p * Number(d.qty); priced += Number(d.qty); }
  }

  const people = {};
  for (const d of drunk) people[d.user || '?'] = (people[d.user || '?'] || 0) + Number(d.qty);

  const total = count(drunk);
  const wineLink = (id, extra) => {
    const w = app.data.winesById[id];
    return `<button class="card" data-wine="${esc(id)}"><span class="card-title">${esc(w ? wineTitle(w) : id)}</span>${extra}</button>`;
  };

  show(`
    ${topBar(year === thisYear ? 'This year' : String(year), '#/menu')}
    ${messageBox(error, 'warn')}
    ${years.length > 1 ? `
      <div class="segmented" role="group" aria-label="Year">
        ${years.map(y => `<button class="btn ${y === year ? 'is-on' : ''}" data-year="${y}">${y}</button>`).join('')}
      </div>` : ''}

    ${drinks === null && !all.length ? '<p class="quiet">Loading…</p>' : `
    <div class="stat-grid">
      <div class="stat"><span class="stat-number">${total.toLocaleString('en-GB')}</span><span>${total === 1 ? 'bottle' : 'bottles'} drunk</span></div>
      <div class="stat"><span class="stat-number">${count(given)}</span><span>given away</span></div>
      ${priced ? `<div class="stat"><span class="stat-number">£${Math.round(spent).toLocaleString('en-GB')}</span><span>what they cost${priced < total ? ` (${priced} of ${total} have a price)` : ''}</span></div>` : ''}
    </div>

    ${total ? `
      <h2>Month by month</h2>
      <div class="bars">
        ${perMonth.slice(0, lastMonth + 1).map((n, m) => `
          <div class="bar-row">
            <span class="bar-label">${MONTHS[m]}</span>
            <span class="bar-track"><span class="bar" style="width:${(n / maxMonth) * 100}%"></span></span>
            <span class="bar-value">${n}</span>
          </div>`).join('')}
      </div>

      <h2>By colour</h2>
      <p>${Object.entries(colours).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${esc(c)}: <strong>${n}</strong>`).join(' · ')}</p>

      ${Object.keys(people).length > 1 ? `<p class="quiet">Recorded by ${Object.entries(people).map(([p, n]) => `${esc(p)} (${n})`).join(', ')}</p>` : ''}

      <h2>Most drunk</h2>
      <div class="cards">${top.map(([id, n]) => wineLink(id, `<span class="card-where">${esc(bottles(n))}</span>`)).join('')}</div>

      ${rated.length ? `
        <h2>Best rated</h2>
        <div class="cards">${rated.map(d => wineLink(d.wine_id, `
          <span class="stars-line">${starsHtml(d.rating)}</span>`)).join('')}</div>` : ''}
    ` : `<p class="quiet">Nothing recorded as drunk in ${year} yet.</p>`}`}
  `);

  on('[data-year]', e => { year = Number(e.currentTarget.dataset.year); draw(); });
  on('[data-wine]', e => go(`#/wine/${e.currentTarget.dataset.wine}`));
}
