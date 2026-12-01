// The cellar map's first screen (Phase 3): the 3D room seen from the doorway.
// Tap a wall (or its button) and the camera swings round to face it, then the
// flat wall map opens. Everything here also works without the 3D picture.

import { app } from '../app.js';
import { binCategory, CATEGORY_WORDS } from '../rules.js';
import { show, on, go } from '../ui.js';
import { createRoom, webglAvailable } from '../room3d.js';

let room = null;          // the 3D room, kept between visits so it only loads once
let roomData = null;      // which version of the cellar list it was drawn from
let busy = false;         // true while the camera is moving

const WALL_VIEW = { Left: 'L', End: 'E', Right: 'R' };

export function roomScreen() {
  const cameFrom = app.roomFrom;   // set when coming back from a wall
  app.roomFrom = '';
  busy = false;

  show(`
    <header class="top-bar"><a class="btn btn-back" href="#/">‹ Home</a><h1>Cellar map</h1></header>
    <div class="room-stage" id="room-stage">
      <p class="room-message" id="room-message">Setting up the room…</p>
    </div>
    <p class="room-help">Tap a wall to look at it closely, or choose one here:</p>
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
  `, { wide: false });

  on('[data-wall]', e => openWall(e.currentTarget.dataset.wall));
  draw(cameFrom);
}

async function draw(cameFrom) {
  const stage = document.getElementById('room-stage');
  const message = document.getElementById('room-message');
  if (!webglAvailable()) {
    message.textContent = 'This device can\'t show the 3D room. Use the wall buttons below.';
    return;
  }
  try {
    const categoryOf = code => binCategory(code, app.data) || 'unknown';
    if (!room) {
      room = await createRoom(stage, { bins: app.data.bins, binCategory: categoryOf, onWall: openWall });
      roomData = app.data;
    } else {
      room.attach(stage);
      if (roomData !== app.data) { room.setData(app.data.bins, categoryOf); roomData = app.data; }
    }
    if (!stage.isConnected) return;          // left the screen while it was loading
    message.remove();
    if (cameFrom) room.flyFrom(cameFrom); else room.setDoorView();
  } catch (err) {
    console.error(err);
    message.textContent = navigator.onLine
      ? 'The 3D room couldn\'t be shown. Use the wall buttons below.'
      : 'The 3D room needs an internet connection the first time. Use the wall buttons below.';
  }
}

/** Swing the camera to the wall, then open the flat wall map. */
function openWall(wall) {
  if (busy) return;
  const toMap = () => {
    if (location.hash !== '#/room') return;   // they've gone elsewhere meanwhile
    app.pick = null;
    app.mapView = WALL_VIEW[wall];
    app.mapBin = '';
    go('#/map');
  };
  if (!room || !document.getElementById('room-stage').contains(document.querySelector('.room-canvas'))) {
    toMap();
    return;
  }
  busy = true;
  room.flyTo(wall, toMap);
}
