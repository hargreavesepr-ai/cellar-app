// The cellar map (Phase 2): the walls laid out like the drawing's elevations.
// Each bin is a big tile showing its code, what's in it and the free space,
// coloured by the readiness of most of its bottles.
//
// Two modes:
//   normal – tapping a bin shows what's in it (beside the map on an iPad, its own screen on a phone)
//   pick   – opened from "Moved to…": tapping a bin chooses where the bottles go; full bins are dimmed

import { app } from '../app.js';
import {
  binContents, binCategory, binGridPlace, binPos, colLetter, oldCode, newStyleCodes, freeSpace, usedSpace, specialKind, wouldOverfill, describeBin, wineTitle, wineByline, bottles,
  drinkCategory, CATEGORY_WORDS,
} from '../rules.js';
import { esc, show, on, go, unionRect, reduceMotion } from '../ui.js';


/** The wall views. On a narrow screen the long left wall is shown in two halves so the tiles stay big. */
function wallViews(split) {
  const left = split
    ? [
        { id: 'L1', wall: 'Left', cols: [1, 2, 3], label: 'Left wall – door end', door: 'left' },
        { id: 'L2', wall: 'Left', cols: [4, 5, 6], label: 'Left wall – far end' },
      ]
    : [{ id: 'L', wall: 'Left', cols: [1, 2, 3, 4, 5, 6], label: 'Left wall', door: 'left' }];
  return [
    ...left,
    { id: 'E', wall: 'End', cols: [7, 8], label: 'End wall', note: 'Facing you as you walk in' },
    { id: 'R', wall: 'Right', cols: [9, 10, 11, 12], label: 'Right wall', door: 'right', worktop: true },
  ];
}

/** The view that shows a bin, e.g. C4 → the left wall (or its far half). */
function viewForBin(code, views) {
  const bin = app.data.binsByCode[code];
  if (!bin) return views[0];
  if (specialKind(bin)) return views.find(v => v.wall === bin.wall) || views[0];
  return views.find(v => v.wall === bin.wall && v.cols.includes(binPos(bin).col)) || views[0];
}

/** The wall views for the screen as it is now (the 3D room uses this to frame the same bins). */
export function currentWallViews() {
  return wallViews(layout().split);
}

function layout() {
  const wide = window.matchMedia('(min-width: 760px)').matches;   // iPad: map and bin side by side
  const mapWidth = wide ? window.innerWidth - 420 : Math.min(window.innerWidth, 720) - 40;
  return { wide, split: mapWidth / 6 < 100 };
}

export function mapScreen() {
  const data = app.data;
  const pick = app.pick && !app.pick.chosen ? app.pick : null;
  const { wide, split } = layout();
  const views = wallViews(split);

  // Which wall to show: the one asked for, or the one holding the selected bin.
  let view = views.find(v => v.id === app.mapView);
  if (!view && app.mapView) view = views.find(v => v.id[0] === app.mapView[0]);   // L ↔ L1/L2 after rotating
  if (!view) view = viewForBin((pick && pick.fromBin) || app.mapBin, views);
  app.mapView = view.id;

  const header = pick
    ? `<header class="top-bar">
         <button class="btn btn-back js-cancel-pick">‹ Cancel</button>
         <h1>Choose a bin</h1>
       </header>
       <p class="pick-help"><strong>Where ${pick.qty === 1 ? 'is the bottle' : `are the ${pick.qty} bottles`} of
         ${esc(pick.title)} going?</strong> Tap a bin. Greyed-out bins look full.</p>`
    : `<header class="top-bar"><button class="btn btn-back js-to-room">‹ Room</button><h1>${esc(view.label)}</h1></header>`;

  const tabs = `
    <div class="wall-tabs segmented" role="tablist">
      ${views.map(v => `
        <button class="btn ${v.id === view.id ? 'is-on' : ''}" role="tab"
                aria-selected="${v.id === view.id}" data-view="${v.id}">${esc(v.label)}</button>`).join('')}
    </div>`;

  const mapHtml = `
    ${tabs}
    ${view.note ? `<p class="quiet wall-note">${esc(view.note)}</p>` : ''}
    ${wallHtml(view, pick)}
    ${legendHtml()}`;

  const panel = !pick && wide
    ? `<aside class="bin-panel">${app.mapBin ? binDetailsHtml(app.mapBin) : '<p class="quiet">Tap a bin to see what\'s in it.</p>'}</aside>`
    : '';

  show(`
    ${header}
    <div class="${panel ? 'map-layout' : ''}">
      <section class="map-area">${mapHtml}</section>
      ${panel}
    </div>
  `, { wide: !!panel || wide });

  on('[data-view]', e => {
    app.mapView = e.currentTarget.dataset.view;
    mapScreen();
  });

  on('[data-bin]', e => {
    const code = e.currentTarget.dataset.bin;
    if (pick) {
      pick.chosen = code;
      history.back();             // back to the bottle screen, which carries on with this bin
    } else if (wide) {
      app.mapBin = code;
      mapScreen();
    } else {
      app.mapBin = code;
      go(`#/bin/${code}`);
    }
  });

  on('.js-cancel-pick', () => history.back());
  on('.js-to-room', () => leaveForRoom(view));
  bindWineLinks();
}

/**
 * Back to the 3D room. A copy of the flat wall is left floating where it was, so the room
 * screen can shrink it onto the 3D bins before the camera swings out.
 */
function leaveForRoom(view) {
  const wall = document.querySelector('.wall');
  const tiles = unionRect(document.querySelectorAll('.wall .tile-cell'));
  if (wall && tiles && !reduceMotion()) {
    const r = wall.getBoundingClientRect();
    const copy = wall.cloneNode(true);
    Object.assign(copy.style, {
      position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      margin: '0', zIndex: '50', transformOrigin: '0 0', pointerEvents: 'none',
    });
    copy.classList.add('morph');
    document.body.appendChild(copy);
    app.roomReturn = { view, overlay: copy, origin: { left: r.left, top: r.top }, tiles };
  } else {
    app.roomReturn = { view };
  }
  go('#/room');
}

/**
 * One wall as a grid: column letters across the top, row numbers down the side, then the bins.
 * Bin "D-3" is in column D, row 3.
 */
function wallHtml(view, pick) {
  const data = app.data;
  const first = view.cols[0];
  const bins = data.bins.filter(b => b.wall === view.wall && (specialKind(b) || view.cols.includes(binPos(b).col)));

  // The right wall from the top: pegs, then the worktop with its magnum trays, then rows 5 and 6 under it.
  const has = kind => bins.some(b => specialKind(b) === kind);
  const rows = view.worktop
    ? [...(has('pegs') ? ['pegs'] : []), ...(has('trays') ? ['trays'] : []), 5, 6]
    : [1, 2, 3, 4, 5, 6];
  const line = key => rows.indexOf(key) + 2;            // the grid line for a row (line 1 is the letters)
  // Labels match the codes: "D-3" style (letters across, numbers down) once the Sheet is renamed.
  const renamed = newStyleCodes(data.bins);
  const rowLabels = rows.map((r, i) => `
    <div class="row-label" style="grid-row:${i + 2};grid-column:1">${typeof r === 'string' ? '' : renamed ? r : 'ABCDEF'[r - 1]}</div>`).join('');
  const colLabels = view.cols.map((c, i) => `
    <div class="col-label" style="grid-row:1;grid-column:${i + 2}">${renamed ? colLetter(c) : c}</div>`).join('');

  const worktop = view.worktop && !has('trays') ? `<div class="worktop">Worktop – the bins are underneath</div>` : '';

  const tiles = bins.map(bin => {
    const special = specialKind(bin);
    if (special === 'trays') return `<div class="tile-cell on-worktop" style="grid-row:${line('trays')};grid-column:2 / -1">${tileHtml(bin, pick)}</div>`;
    const p = binGridPlace(bin);
    if (special === 'pegs') return `<div class="tile-cell" style="grid-row:${line('pegs')};grid-column:${p.col - first + 2}">${tileHtml(bin, pick)}</div>`;
    const colStart = p.col - first + 2;
    const colEnd = Math.min(p.colEnd, view.cols[view.cols.length - 1]) - first + 3;
    return `<div class="tile-cell" style="grid-row:${line(p.row)} / ${line(p.rowEnd) + 1};grid-column:${colStart} / ${colEnd}">
              ${tileHtml(bin, pick)}
            </div>`;
  }).join('');

  const door = view.door
    ? `<p class="door door-${view.door}">${view.door === 'left' ? '← Door this side' : 'Door this side →'}</p>`
    : '';

  return `
    ${worktop}
    <div class="wall ${view.worktop ? 'wall-right' : ''}" style="grid-template-columns: ${view.worktop ? 1 : 1.3}em repeat(${view.cols.length}, minmax(0, 1fr));grid-template-rows: auto ${rows.map(r => (r === 'pegs' ? 'minmax(170px, auto)' : r === 'trays' ? 'auto' : 'minmax(112px, auto)')).join(' ')}">
      ${colLabels}${rowLabels}${tiles}
    </div>
    ${door}`;
}

function shortName(wine) {
  const name = String(wine.name).replace(/^(Château|Chateau|Domaine|Dom\.)\s+/i, '');
  return wine.vintage ? `${name} ${String(wine.vintage).slice(-2)}` : name;
}

function tileHtml(bin, pick) {
  const data = app.data;
  const code = bin.bin;
  const contents = binContents(code, data);
  const count = contents.reduce((t, x) => t + Number(x.row.qty), 0);
  const free = freeSpace(code, data);
  const cat = binCategory(code, data) || 'unknown';

  const names = contents.slice(0, 2).map(x => `<span class="tile-wine">${esc(shortName(x.wine))}</span>`).join('');
  const more = contents.length > 2 ? `<span class="tile-more">+${contents.length - 2} more</span>` : '';

  let classes = `tile cat-${cat}`;
  let foot = free > 0 ? `${free} free` : 'Full';
  let note = '';
  if (pick) {
    if (code === pick.fromBin) { classes += ' is-from'; note = 'Now here'; }
    else {
      if (wouldOverfill(code, data.winesById[pick.wineId], pick.qty, data)) classes += ' is-dim';
      if (contents.some(x => x.wine.wine_id === pick.wineId)) note = 'Same wine';
    }
  }
  if (!pick && code === app.mapBin && layout().wide) classes += ' is-selected';

  const label = `${code}, ${count ? bottles(count) : 'empty'}, ${free > 0 ? `${free} free` : 'full'}${count && CATEGORY_WORDS[cat] ? `, ${CATEGORY_WORDS[cat].toLowerCase()}` : ''}`;
  return `
    <button class="${classes}" data-bin="${esc(code)}" aria-label="${esc(label)}">
      <span class="tile-code">${specialKind(bin) === 'pegs' ? esc(code).replace('-', '-<br>') : esc(code)}</span>
      <span class="tile-count">${count ? `${count}<span class="tile-word"> ${count === 1 ? 'bottle' : 'bottles'}</span>` : 'Empty'}</span>
      ${names}${more}
      ${note ? `<span class="tile-note">${esc(note)}</span>` : ''}
      <span class="tile-free">${esc(foot)}</span>
    </button>`;
}

function legendHtml() {
  return `
    <div class="legend">
      ${['soon', 'well', 'notready', 'empty'].map(c =>
        `<span class="legend-item"><span class="swatch cat-${c}"></span>${CATEGORY_WORDS[c]}</span>`).join('')}
      <span class="legend-item">Numbers in a bin are bottles. ${newStyleCodes(app.data.bins) ? 'Columns are letters, rows are numbers: row 1 is the top, 6 the floor.' : 'Row A is the top, F the floor.'} Tap a bin to see its wines.</span>
    </div>`;
}

/** What's in one bin: used for the iPad side panel and the phone's bin screen. */
export function binDetailsHtml(code) {
  const data = app.data;
  const bin = data.binsByCode[code];
  if (!bin) return `<p>There is no bin called ${esc(code)}.</p>`;
  const contents = binContents(code, data);
  const count = contents.reduce((t, x) => t + Number(x.row.qty), 0);
  const free = freeSpace(code, data);
  const capacity = Number(bin.capacity_75cl);
  const holds = specialKind(bin) === 'trays' ? `${Math.floor(capacity / 2)} magnums` : capacity;
  const used = usedSpace(code, data);

  const space = free > 0
    ? `${free} ${free === 1 ? 'space' : 'spaces'} free (holds about ${holds})`
    : used > capacity
      ? `Full – more than its estimated ${holds}`
      : `Full (holds about ${holds})`;

  const list = contents.map(({ row, wine }) => {
    const cat = drinkCategory(wine, data.settings);
    return `
      <button class="card cat-${cat || 'unknown'}" data-wine-link="${esc(wine.wine_id)}">
        <span class="card-title">${esc(wineTitle(wine))}</span>
        ${wineByline(wine) ? `<span class="card-quiet">${esc(wineByline(wine))}</span>` : ''}
        <span class="card-where">${esc(bottles(Number(row.qty)))}${cat ? ` · ${esc(CATEGORY_WORDS[cat])}` : ''}</span>
      </button>`;
  }).join('');

  return `
    <h2 class="bin-title">${esc(describeBin(code, data.binsByCode))}</h2>
    ${newStyleCodes(data.bins) && oldCode(bin) ? `<p class="quiet">Was ${esc(oldCode(bin))} before the bins were renamed.</p>` : ''}
    <p><strong>${count ? esc(bottles(count)) : 'Empty'}</strong> · ${esc(space)}</p>
    ${bin.note ? `<p class="quiet">${esc(bin.note)}</p>` : ''}
    <div class="cards">${list || '<p class="quiet">Nothing in this bin.</p>'}</div>`;
}

export function bindWineLinks() {
  on('[data-wine-link]', e => go(`#/wine/${e.currentTarget.dataset.wineLink}`));
}

// Redraw when an iPad is turned round, so the layout fits.
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (location.hash === '#/map') mapScreen();
  }, 200);
});
