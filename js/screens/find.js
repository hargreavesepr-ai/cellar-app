// Find a bottle: one big search box. "beaumont 2011" and "Beaumont" both work.

import { app } from '../app.js';
import { search, wineTitle, wineByline, cellarRows, elsewhereLine, bottles } from '../rules.js';
import { esc, show, topBar, go, main } from '../ui.js';

export function findScreen() {
  show(`
    ${topBar('Find a bottle', '#/')}
    <label class="field-label" for="q">Type a name, a year or a region</label>
    <input id="q" class="search" type="search" autocomplete="off" autocorrect="off"
           autocapitalize="off" spellcheck="false" enterkeyhint="search"
           placeholder="For example: labegorce" value="${esc(app.findQuery)}">
    <div id="results" class="results" aria-live="polite"></div>
  `);

  const input = document.getElementById('q');
  input.addEventListener('input', () => {
    app.findQuery = input.value;
    showResults();
  });
  // "Search" on the iPhone keyboard just closes the keyboard.
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  if (!app.findQuery) input.focus();
  showResults();
}

function showResults() {
  const box = document.getElementById('results');
  const query = app.findQuery.trim();
  if (!query) { box.innerHTML = ''; return; }

  const found = search(query, app.data);
  if (found.length === 0) {
    box.innerHTML = `<p class="quiet">Nothing matches "${esc(query)}". Try fewer letters, or just the name.</p>`;
    return;
  }

  box.innerHTML = found.map(({ wine, inCellar }) => {
    const rows = cellarRows(wine.wine_id, app.data);
    const bins = rows.length === 1 ? `bin ${rows[0].bin}` : `bins ${rows.map(s => `${s.bin} (${s.qty})`).join(', ')}`;
    const other = elsewhereLine(wine.wine_id, app.data);
    return `
      <button class="card result ${inCellar ? '' : 'result-elsewhere'}" data-wine="${esc(wine.wine_id)}">
        <span class="card-title">${esc(wineTitle(wine))}</span>
        ${wineByline(wine) ? `<span class="card-quiet">${esc(wineByline(wine))}</span>` : ''}
        ${inCellar
          ? `<span class="card-where">${esc(bottles(inCellar))} in the cellar – ${esc(bins)}</span>`
          : ''}
        ${other ? `<span class="card-quiet">${esc(other)}</span>` : ''}
      </button>`;
  }).join('');

  main().querySelectorAll('[data-wine]').forEach(el =>
    el.addEventListener('click', () => go(`#/wine/${el.dataset.wine}`)));
}
