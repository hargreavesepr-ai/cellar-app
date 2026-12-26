// Print the walls: each wall laid out like the drawing, with every wine and count in each bin.
// One wall per A4 landscape page, for pinning up in the wine room or checking a stocktake.
// (Not a label to scan: there are no QR codes anywhere.)

import { app } from '../app.js';
import { binContents, binGridPlace, binPos, colLetter, oldCode, newStyleCodes, specialKind, freeSpace, binCategory, wineTitle, CATEGORY_WORDS } from '../rules.js';
import { esc, show, on, topBar } from '../ui.js';

const WALLS = [
  { wall: 'Left', title: 'Left wall', note: 'The door is on the left of this page.', rows: [1, 2, 3, 4, 5, 6] },
  { wall: 'End', title: 'End wall', note: 'Facing you as you walk in.', rows: [1, 2, 3, 4, 5, 6] },
  { wall: 'Right', title: 'Right wall', note: 'Pegs above the worktop, magnum trays on it, bins underneath. The door is on the right of this page.', rows: [5, 6] },
];

export function printScreen() {
  const data = app.data;
  const printed = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  const walls = WALLS.map(w => {
    const bins = data.bins.filter(b => b.wall === w.wall);
    const cols = [...new Set(bins.filter(b => !specialKind(b)).map(b => binPos(b).col))].sort((a, b) => a - b);
    const extra = ['pegs', 'trays'].filter(k => bins.some(b => specialKind(b) === k));   // rows above the numbered ones
    const rows = [...extra, ...w.rows];
    const line = key => rows.indexOf(key) + 2;
    const renamed = newStyleCodes(data.bins);
    const cells = bins.map(bin => {
      const special = specialKind(bin);
      const p = binGridPlace(bin);
      if (special) { p.row = p.rowEnd = special; }
      const c0 = cols.indexOf(p.col) + 2;
      const c1 = cols.indexOf(Math.min(p.colEnd, cols[cols.length - 1])) + 3;
      const contents = binContents(bin.bin, data);
      const total = contents.reduce((t, x) => t + Number(x.row.qty), 0);
      const free = freeSpace(bin.bin, data);
      const cat = binCategory(bin.bin, data) || 'unknown';
      return `
        <div class="print-bin cat-${cat}" style="grid-row:${line(p.row)} / ${line(p.rowEnd) + 1};grid-column:${special === 'trays' ? '2 / -1' : `${c0} / ${c1}`}">
          <div class="print-bin-head"><strong>${esc(bin.bin)}${renamed && oldCode(bin) ? ` <span class="was">(was ${esc(oldCode(bin))})</span>` : ''}</strong>
            <span>${total} ${total === 1 ? 'bottle' : 'bottles'}${free > 0 ? ` · ${free} free` : ' · full'}</span></div>
          <ul>${contents.map(({ row, wine }) => `<li>${esc(wineTitle(wine))} <b>×${esc(row.qty)}</b></li>`).join('')}</ul>
        </div>`;
    }).join('');
    const rowLabels = rows.map((r, i) => `<div class="print-row" style="grid-row:${i + 2};grid-column:1">${typeof r === 'string' ? '' : renamed ? r : 'ABCDEF'[r - 1]}</div>`).join('');
    const colLabels = cols.map((c, i) => `<div class="print-row" style="grid-row:1;grid-column:${i + 2}">${renamed ? colLetter(c) : c}</div>`).join('');
    return `
      <section class="print-wall">
        <h2>${esc(w.title)}</h2>
        <p class="quiet">${esc(w.note)} Printed ${esc(printed)}.</p>
        <div class="print-grid" style="grid-template-columns: 1.5em repeat(${cols.length}, minmax(0, 1fr))">
          ${colLabels}${rowLabels}${cells}
        </div>
      </section>`;
  }).join('');

  show(`
    <div class="no-print">
      ${topBar('Print the walls', '#/menu')}
      <p>Each wall prints on its own landscape page, with every wine and how many are in each bin.</p>
      <button class="btn btn-primary js-print">Print</button>
      <p class="quiet">On an iPhone or iPad this opens the share sheet's Print, where you can also save it as a PDF.</p>
    </div>
    <div class="print-legend">
      ${['soon', 'well', 'notready', 'empty'].map(c => `<span class="legend-item"><span class="swatch cat-${c}"></span>${CATEGORY_WORDS[c]}</span>`).join('')}
    </div>
    ${walls}
  `, { wide: true });

  on('.js-print', () => window.print());
}
