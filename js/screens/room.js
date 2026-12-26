// The cellar map's first screen (Phase 3): the 3D room seen from the doorway.
//
// Tap a wall (or its button): the camera swings round until the wall's bins fill the
// picture exactly as the flat wall map lays them out, then the picture slides and
// stretches onto the flat tiles while fading into them. "‹ Room" on the flat map does
// the reverse. Everything here also works without the 3D picture.

import { app } from '../app.js';
import { binCategory, binContents, CATEGORY_WORDS } from '../rules.js';
import { show, on, go, unionRect, reduceMotion } from '../ui.js';
import { createRoom, webglAvailable } from '../room3d.js';
import { currentWallViews } from './map.js';

let room = null;          // the 3D room, kept between visits so it only loads once
let roomData = null;      // which version of the cellar list it was drawn from
let busy = false;         // true while the camera is moving

export function roomScreen() {
  const back = app.roomReturn;    // set when coming back from a flat wall
  app.roomReturn = null;
  busy = false;

  show(`
    <header class="top-bar"><a class="btn btn-back" href="#/">‹ Home</a><h1>Cellar map</h1></header>
    <div class="room-stage" id="room-stage">
      <p class="room-message" id="room-message">Setting up the room…</p>
    </div>
    <p class="room-help">The strip under each bin shows what's ready: black, yellow or blue. Tap a wall to look closely, or choose one:</p>
    <div class="segmented room-walls" role="group" aria-label="Walls">
      <button class="btn" data-wall="Left">Left wall</button>
      <button class="btn" data-wall="End">End wall</button>
      <button class="btn" data-wall="Right">Right wall</button>
    </div>
    <a class="btn btn-secondary" href="#/bins">Show as list</a>
    <div class="legend">
      ${['soon', 'well', 'notready', 'empty'].map(c =>
        `<span class="legend-item"><span class="swatch cat-${c}"></span>${CATEGORY_WORDS[c]}</span>`).join('')}
    </div>
  `);

  on('[data-wall]', e => openWall(e.currentTarget.dataset.wall));
  draw(back);
}

// ---------- Drawing the room ----------

async function draw(back) {
  const stage = document.getElementById('room-stage');
  const message = document.getElementById('room-message');
  if (!webglAvailable()) {
    message.textContent = 'This device can\'t show the 3D room. Use the wall buttons below.';
    dropOverlay(back);
    return;
  }
  try {
    const options = {
      bins: app.data.bins,
      binCategory: code => binCategory(code, app.data) || 'unknown',
      binBottles,
    };
    if (!room) {
      room = await createRoom(stage, { ...options, onWall: openWall });
      roomData = app.data;
    } else {
      room.attach(stage);
      if (roomData !== app.data) { room.setData(options.bins, options.binCategory, binBottles); roomData = app.data; }
    }
    if (!stage.isConnected) { dropOverlay(back); return; }   // left the screen while it was loading
    message.remove();
    if (back && back.view) comeBackFrom(back);
    else room.setDoorView();
  } catch (err) {
    console.error(err);
    dropOverlay(back);
    message.textContent = navigator.onLine
      ? 'The 3D room couldn\'t be shown. Use the wall buttons below.'
      : 'The 3D room needs an internet connection the first time. Use the wall buttons below.';
  }
}

// If the list is refreshed while the room is on screen, redraw its bottles.
window.addEventListener('cellar-data', () => {
  if (!room || busy || !app.data || location.hash !== '#/room') return;
  room.setData(app.data.bins, code => binCategory(code, app.data) || 'unknown', binBottles);
  roomData = app.data;
});

/** One entry per bottle in a bin, with its wine, so the 3D room can draw the right bottles. */
function binBottles(code) {
  return binContents(code, app.data).flatMap(({ row, wine }) =>
    Array.from({ length: Number(row.qty) }, () => ({ wine })));
}

// ---------- Room → flat wall ----------

/** Swing the camera to the wall, then hand over to the flat wall map. */
function openWall(wall) {
  if (busy) return;
  const view = currentWallViews().find(v => v.wall === wall);   // on a phone, the door end of the left wall
  const toMap = () => {
    if (location.hash !== '#/room') return;   // they've gone elsewhere meanwhile
    app.pick = null;
    app.mapView = view.id;
    app.mapBin = '';
    go('#/map');
  };
  const canvas = document.querySelector('#room-stage .room-canvas');
  if (!room || !canvas) { toMap(); return; }
  busy = true;
  room.flyTo(view, () => {
    if (reduceMotion()) { toMap(); return; }
    morphIntoMap(view, toMap);
  });
}

/**
 * The hand-over: a still of the 3D wall is laid over the screen, the flat map opens
 * underneath, and the still slides and stretches so each 3D bin lands on its flat tile,
 * fading out as it goes while the map fades in.
 */
function morphIntoMap(view, toMap) {
  const stage = document.getElementById('room-stage');
  const s = stage.getBoundingClientRect();
  const bins = room.binsOnScreen(view);
  const still = new Image();
  still.src = room.snapshot();
  still.className = 'morph';
  Object.assign(still.style, {
    position: 'fixed', left: `${s.left}px`, top: `${s.top}px`, width: `${s.width}px`, height: `${s.height}px`,
    zIndex: '50', transformOrigin: '0 0', pointerEvents: 'none', borderRadius: '20px',
  });
  document.body.appendChild(still);

  window.addEventListener('cellar-screen', () => requestAnimationFrame(() => {
    const tiles = unionRect(document.querySelectorAll('.wall .tile-cell'));
    if (!tiles) { still.remove(); return; }
    const sx = tiles.width / bins.w, sy = tiles.height / bins.h;
    const tx = tiles.left - s.left - sx * bins.x, ty = tiles.top - s.top - sy * bins.y;
    const ms = 480;
    still.animate([{ transform: 'none' }, { transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})` }],
      { duration: ms, easing: 'cubic-bezier(.3,.7,.25,1)', fill: 'forwards' });
    still.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in', fill: 'forwards' })
      .finished.then(() => still.remove(), () => still.remove());
    document.getElementById('main').animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms * 0.8, easing: 'ease-out' });
  }), { once: true });
  setTimeout(() => still.remove(), 2000);     // never leave it behind
  toMap();
}

// ---------- Flat wall → room ----------

/**
 * Coming back: start facing the same wall, shrink the floating copy of the flat wall onto
 * the 3D bins while it fades, then swing out to the doorway.
 */
function comeBackFrom({ view, overlay, origin, tiles }) {
  room.showWall(view);
  if (!overlay) { room.flyFrom(view); return; }
  const s = document.getElementById('room-stage').getBoundingClientRect();
  const bins = room.binsOnScreen(view);
  const sx = bins.w / tiles.width, sy = bins.h / tiles.height;
  const tx = s.left + bins.x - origin.left - sx * (tiles.left - origin.left);
  const ty = s.top + bins.y - origin.top - sy * (tiles.top - origin.top);
  const ms = 420;
  overlay.animate([{ transform: 'none' }, { transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})` }],
    { duration: ms, easing: 'cubic-bezier(.3,.7,.25,1)', fill: 'forwards' });
  overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in', fill: 'forwards' })
    .finished.then(() => { overlay.remove(); room.flyFrom(view); }, () => overlay.remove());
  setTimeout(() => overlay.remove(), 2000);
}

/** No 3D: just fade away the floating copy of the flat wall. */
function dropOverlay(back) {
  if (!back || !back.overlay) return;
  back.overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200 }).finished
    .then(() => back.overlay.remove(), () => back.overlay.remove());
}
