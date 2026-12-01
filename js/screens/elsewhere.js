// Elsewhere: wine kept in reserves (The Wine Society) and en barrique (bought, not delivered yet).
// Grouped like the room, searchable. Tapping a wine opens its bottle screen, where
// "Arrived in cellar" and "Sent to storage" live.

import { app } from '../app.js';
import { wineTitle, wineByline, plain, sumQty, bottles } from '../rules.js';
import { esc, show, topBar, go } from '../ui.js';

const PLACES = [
  ['Reserves', 'In reserves', 'At The Wine Society'],
  ['En Barrique', 'En barrique', 'Bought, not delivered yet'],
];
const GROUP_ORDER = ['Whites', 'Spain, Portugal & rest', 'Bordeaux', 'Rhône', 'Sweet, Madeira & tawny', 'Vintage port', 'Magnums'];

export function elsewhereScreen() {
  show(`
    ${topBar('Elsewhere', '#/menu')}
    <label class="field-label" for="q">Search reserves and en barrique</label>
    <input id="q" class="search" type="search" autocomplete="off" autocorrect="off" autocapitalize="off"
           spellcheck="false" enterkeyhint="search" placeholder="For example: chave" value="${esc(app.elsewhereQuery || '')}">
    <div id="results"></div>
  `);
  const input = document.getElementById('q');
  input.addEventListener('input', () => { app.elsewhereQuery = input.value; list(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  list();
}

function list() {
  const data = app.data;
  const words = plain(app.elsewhereQuery || '').split(/\s+/).filter(Boolean);
  const matches = wine => {
    const hay = plain([wine.name, wine.producer, wine.vintage, wine.appellation, wine.region].join(' '));
    return words.every(w => hay.includes(w));
  };

  const html = PLACES.map(([location, title, note]) => {
    const byWine = {};
    for (const s of data.stock) {
      if (s.location !== location) continue;
      const wine = data.winesById[s.wine_id];
      if (!wine || !matches(wine)) continue;
      (byWine[s.wine_id] ||= { wine, rows: [] }).rows.push(s);
    }
    const items = Object.values(byWine);
    if (!items.length) return words.length ? '' : `<h2>${esc(title)}</h2><p class="quiet">None.</p>`;

    const groups = {};
    for (const it of items) (groups[it.wine.group || 'Other'] ||= []).push(it);
    const groupNames = Object.keys(groups).sort((a, b) =>
      (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));

    const total = sumQty(items.flatMap(it => it.rows));
    return `
      <h2>${esc(title)}: ${esc(bottles(total))}</h2>
      <p class="quiet">${esc(note)}</p>
      ${groupNames.map(g => `
        <h3 class="group-title">${esc(g)}</h3>
        <div class="cards">
          ${groups[g]
            .sort((a, b) => wineTitle(a.wine).localeCompare(wineTitle(b.wine)))
            .map(({ wine, rows }) => {
              const due = [...new Set(rows.map(r => r.delivery_due).filter(Boolean))].join(', ');
              const byline = wineByline(wine);
              return `
                <button class="card" data-wine="${esc(wine.wine_id)}">
                  <span class="card-title">${esc(wineTitle(wine))}</span>
                  ${byline ? `<span class="card-quiet">${esc(byline)}</span>` : ''}
                  <span class="card-where">${esc(bottles(sumQty(rows)))}${due ? ` – due ${esc(due)}` : ''}</span>
                </button>`;
            }).join('')}
        </div>`).join('')}`;
  }).join('');

  const box = document.getElementById('results');
  box.innerHTML = html || `<p class="quiet">Nothing matches "${esc(app.elsewhereQuery)}".</p>`;
  box.querySelectorAll('[data-wine]').forEach(el => el.addEventListener('click', () => go(`#/wine/${el.dataset.wine}`)));
}
