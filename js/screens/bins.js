// "Show as list": every bin, wall by wall, in the order you walk past them.

import { app } from '../app.js';
import { binContents, binCategory, freeSpace, describeBin, bottles, binPos, specialKind, CATEGORY_WORDS } from '../rules.js';
import { esc, show, on, go, topBar } from '../ui.js';

const WALLS = [
  ['Left', 'Left wall'],
  ['End', 'End wall'],
  ['Right', 'Right wall'],
];

export function binsScreen() {
  const data = app.data;
  const sections = WALLS.map(([wall, title]) => {
    const bins = data.bins
      .filter(b => b.wall === wall)
      .sort((a, b) => {
        const pa = binPos(a), pb = binPos(b);
        const order = b => ['', 'trays', 'pegs'].indexOf(specialKind(b));   // bins, then trays, then pegs
        if (order(a) !== order(b)) return order(a) - order(b);
        return wall === 'Right'
          ? pb.col - pa.col || pa.rowIdx - pb.rowIdx                     // nearest the door first
          : pa.col - pb.col || pa.rowIdx - pb.rowIdx;
      });
    const cards = bins.map(bin => {
      const count = binContents(bin.bin, data).reduce((t, x) => t + Number(x.row.qty), 0);
      const free = freeSpace(bin.bin, data);
      const cat = binCategory(bin.bin, data) || 'unknown';
      const facts = [count ? bottles(count) : 'Empty', free > 0 ? `${free} free` : 'Full'];
      if (CATEGORY_WORDS[cat] && cat !== 'empty') facts.push(CATEGORY_WORDS[cat]);
      return `
        <button class="card cat-${cat}" data-bin="${esc(bin.bin)}">
          <span class="card-title">${esc(describeBin(bin.bin, data.binsByCode))}</span>
          <span class="card-where">${esc(facts.join(' · '))}</span>
        </button>`;
    }).join('');
    return `<h2>${esc(title)}</h2><div class="cards">${cards}</div>`;
  }).join('');

  show(`${topBar('All the bins', '#/room')}${sections}`);
  on('[data-bin]', e => { app.mapBin = e.currentTarget.dataset.bin; go(`#/bin/${e.currentTarget.dataset.bin}`); });
}
