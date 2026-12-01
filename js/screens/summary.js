// Summary: how many bottles there are and where – cellar, reserves, en barrique, to check –
// then the same by group (like the original spreadsheet), by colour, and how full the cellar is.

import { app } from '../app.js';
import { sumQty, usedSpace } from '../rules.js';
import { esc, show, on, go, topBar } from '../ui.js';

const PLACES = [
  ['Cellar', 'In the cellar', '#/room'],
  ['Reserves', 'In reserves', '#/elsewhere'],
  ['En Barrique', 'En barrique', '#/elsewhere'],
  ['Check', 'To check (Eric)', ''],
];
const GROUP_ORDER = ['Whites', 'Spain, Portugal & rest', 'Bordeaux', 'Rhône', 'Sweet, Madeira & tawny', 'Vintage port', 'Magnums'];
const fmt = n => Number(n).toLocaleString('en-GB');

export function summaryScreen() {
  const data = app.data;
  const stock = data.stock.filter(s => Number(s.qty) > 0);
  const at = loc => stock.filter(s => s.location === loc);
  const wines = rows => new Set(rows.map(s => s.wine_id)).size;
  const total = sumQty(stock);

  const cards = PLACES.map(([loc, label, link]) => {
    const rows = at(loc);
    if (!rows.length && loc === 'Check') return '';
    const due = loc === 'En Barrique'
      ? [...new Set(rows.map(r => r.delivery_due).filter(Boolean))].slice(0, 3).join(', ') : '';
    const inner = `
      <span class="stat-number">${fmt(sumQty(rows))}</span>
      <span>${esc(label)}</span>
      <span class="quiet">${fmt(wines(rows))} wines${due ? ` · due ${esc(due)}` : ''}</span>`;
    return link
      ? `<button class="stat stat-link" data-go="${link}">${inner}</button>`
      : `<div class="stat">${inner}</div>`;
  }).join('');

  // By group, like the original spreadsheet
  const groups = [...new Set(data.wines.map(w => w.group).filter(Boolean))]
    .sort((a, b) => (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  const groupOf = s => (data.winesById[s.wine_id] || {}).group || 'Other';
  const cols = ['Cellar', 'Reserves', 'En Barrique'];
  const cell = (g, loc) => sumQty(stock.filter(s => groupOf(s) === g && s.location === loc));
  const groupRows = groups.map(g => {
    const n = cols.map(loc => cell(g, loc));
    const all = n.reduce((a, b) => a + b, 0);
    return all ? `<tr><th scope="row">${esc(g)}</th>${n.map(x => `<td>${x ? fmt(x) : '–'}</td>`).join('')}<td><strong>${fmt(all)}</strong></td></tr>` : '';
  }).join('');
  const colTotals = cols.map(loc => sumQty(at(loc)));

  // The cellar: by colour, and how full it is
  const cellar = at('Cellar');
  const colours = {};
  for (const s of cellar) {
    const c = (data.winesById[s.wine_id] || {}).colour || 'Other';
    colours[c] = (colours[c] || 0) + Number(s.qty);
  }
  const capacity = data.bins.reduce((t, b) => t + Number(b.capacity_75cl || 0), 0);
  const used = data.bins.reduce((t, b) => t + usedSpace(b.bin, data), 0);
  const pct = capacity ? Math.round((used / capacity) * 100) : 0;
  const fullBins = data.bins.filter(b => usedSpace(b.bin, data) >= Number(b.capacity_75cl)).length;

  show(`
    ${topBar('Summary', '#/menu')}
    <p class="summary-total"><strong>${fmt(total)}</strong> bottles in all, of ${fmt(wines(stock))} wines</p>

    <div class="stat-grid">${cards}</div>

    <h2>By group</h2>
    <div class="table-wrap">
      <table class="summary-table">
        <thead><tr><th></th><th>Cellar</th><th>Reserve</th><th>Barrique</th><th>Total</th></tr></thead>
        <tbody>${groupRows}</tbody>
        <tfoot><tr><th scope="row">All</th>${colTotals.map(x => `<td>${fmt(x)}</td>`).join('')}<td><strong>${fmt(colTotals.reduce((a, b) => a + b, 0))}</strong></td></tr></tfoot>
      </table>
    </div>

    <h2>The cellar</h2>
    <p>${Object.entries(colours).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${esc(c)}: <strong>${fmt(n)}</strong>`).join(' · ')}</p>
    <div class="bar-row space-row">
      <span class="bar-track"><span class="bar" style="width:${Math.min(100, pct)}%"></span></span>
      <span class="bar-value">${pct}%</span>
    </div>
    <p class="quiet">About ${pct}% full: room for roughly ${fmt(capacity)} standard bottles in ${data.bins.length} bins,
       and ${fullBins} ${fullBins === 1 ? 'bin is' : 'bins are'} full. Bigger bottle shapes take more room, and the capacities are estimates.</p>
  `);

  on('[data-go]', e => { app.pick = null; go(e.currentTarget.dataset.go); });
}
