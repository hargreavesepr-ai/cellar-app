// Home: the cellar only. "Find a bottle" and the "Worth drinking soon" cards.

import { app, refresh } from '../app.js';
import { suggestions, FILTERS, wineTitle, wineByline, cellarRows, describeBin, drinkCategory } from '../rules.js';
import { esc, show, on, go } from '../ui.js';

export function homeScreen() {
  const data = app.data;
  const picks = suggestions(data, app.homeFilter);

  const filterButtons = Object.keys(FILTERS).map(name => `
    <button class="btn btn-filter ${name === app.homeFilter ? 'is-on' : ''}"
            data-filter="${esc(name)}" aria-pressed="${name === app.homeFilter}">${esc(name)}</button>`).join('');

  const cards = picks.map(({ wine, reason }) => {
    const bins = cellarRows(wine.wine_id, data).map(s => s.bin);
    const where = bins.length === 1
      ? `Bin ${describeBin(bins[0], data.binsByCode, false)}`
      : `Bins ${bins.join(' and ')}`;
    return `
      <button class="card cat-${drinkCategory(wine, data.settings)}" data-wine="${esc(wine.wine_id)}">
        <span class="card-title">${esc(wineTitle(wine))}</span>
        ${wineByline(wine) ? `<span class="card-quiet">${esc(wineByline(wine))}</span>` : ''}
        <span class="card-reason">${esc(reason)}</span>
        <span class="card-where">${esc(where)}</span>
      </button>`;
  }).join('');

  show(`
    <header class="top-bar top-bar-home">
      <h1>Our cellar</h1>
      <a class="btn btn-menu" href="#/menu">Menu</a>
    </header>

    <div class="status-row">
      <span class="js-status status"></span>
      <button class="btn btn-small js-refresh">Refresh</button>
    </div>

    <div class="actions actions-2">
      <a class="btn btn-primary btn-huge" href="#/find">Find a bottle</a>
      <button class="btn btn-primary btn-huge js-map">Cellar map</button>
    </div>

    <h2>Worth drinking soon</h2>
    <div class="filters">${filterButtons}</div>
    <div class="cards">
      ${cards || '<p class="quiet">Nothing to suggest for this choice.</p>'}
    </div>
  `);

  on('.js-refresh', () => refresh());
  on('.js-map', () => { app.pick = null; go('#/map'); });
  on('[data-filter]', e => {
    app.homeFilter = e.currentTarget.dataset.filter;
    homeScreen();
  });
  on('[data-wine]', e => go(`#/wine/${e.currentTarget.dataset.wine}`));
}
