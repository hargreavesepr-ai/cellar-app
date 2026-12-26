// The 3D wine room (Phase 3), drawn with three.js.
//
// It's only for finding your way around: the camera starts at the doorway, and
// tapping a wall swings the camera round to face it, framing exactly the bins the
// flat wall map will show. Then the flat map takes over, because tapping small 3D
// bins is hard on a phone. There is no dragging or pinching: everything is a tap.
//
// Which bins exist, where, and their colours come from the Bins and Stock tabs.
// Only the room's measurements are written here (from the Spiral Cellars drawing
// and the photo from the door).

import { binGridPlace, binPos, specialKind } from './rules.js';

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

// ---------- Measurements, in metres ----------
//   x runs across the room, from the left wall (0) to the right wall.
//   z runs from the door (0) to the end wall.
//   y is the height above the floor.
const ROOM = {
  width: 1.37,
  length: 2.9,
  ceiling: 2.4,
  plinth: 0.13,             // the base under row F
  rowHeight: 0.355,         // rows A (top) to F (floor)
  binDepth: 0.33,
  left: {                   // left wall: column 1 is half bins nearest the door, then 2–6
    firstZ: 0.17, halfWidth: 0.2, colWidth: 0.43,
  },
  end: {                    // end wall: columns 7–8; the corner bins in rows E–F are narrower
    face: 2.56, x0: 0.34, colWidth: 0.435, cornerX0: 0.37, cornerWidth: 0.335,
  },
  right: {                  // right wall: columns 9 (far end) to 12 (near the door), under the worktop
    face: 1.03, farZ: 2.56, colWidth: 0.43, worktop: 0.842,
  },
  door: { x0: 0.54, x1: 1.34, height: 2.0 },
};

// Looking from the door towards the end wall, three.js puts larger x on the screen's LEFT.
// The measurements above run from the left wall, so X() flips them across the room.
const X = x => ROOM.width - x;

/** The pegs above the worktop: 6 sets up each column, between these heights. */
const PEGS = { bottom: 1.12, top: 2.12, sets: 6 };

/** The doorway view, as in the photo. */
const DOOR_VIEW = { pos: [X(1.02), 1.6, -0.5], look: [X(0.72), 1.24, 2.0], near: 0.05 };

let THREE = null;

/** Loads three.js once. Throws if there's no connection the first time. */
async function loadThree() {
  if (!THREE) THREE = await import(THREE_URL);
  return THREE;
}

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

/**
 * Builds the room in a container.
 *   bins          – rows of the Bins tab
 *   binCategory   – code → 'soon' | 'well' | 'notready' | 'empty' | 'unknown'
 *   binBottles    – code → one { wine } per bottle, so each bin shows what it really holds
 *   onWall(wall)  – called when someone taps a wall ('Left', 'End' or 'Right')
 *
 * A "wall view" is { wall, cols }: the wall and the columns the flat map shows,
 * e.g. { wall: 'Left', cols: [1, 2, 3] } for the door end of the left wall on a phone.
 */
export async function createRoom(container, { bins, binCategory, binBottles, onWall }) {
  const T = await loadThree();

  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.8;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;      // nothing moves but the camera, so shadows are drawn once
  renderer.setClearColor(0x2a1f1a);
  const canvas = renderer.domElement;
  canvas.className = 'room-canvas';
  container.appendChild(canvas);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(68, 1, 0.05, 20);
  const target = new T.Vector3();
  setView(DOOR_VIEW);

  scene.environment = makeReflections(T, renderer);
  addLights(T, scene);
  const pickables = [];        // meshes a tap can hit, each with userData.wall
  addRoomShell(T, scene, pickables);
  const binGroup = new T.Group();
  scene.add(binGroup);
  let hasPegs = false;         // whether there are pegs above the worktop (decides how much of the right wall to show)
  const kit = makeKit(T);      // shared textures, materials and bottle shapes
  setData(bins, binCategory, binBottles);

  // ---------- Drawing ----------

  function render() { renderer.render(scene, camera); }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // A narrow phone screen needs a wider view to see both walls.
    camera.fov = camera.aspect < 0.8 ? 72 : 60;
    camera.updateProjectionMatrix();
    render();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  function setView(v) {
    camera.position.set(...v.pos);
    target.set(...v.look);
    camera.near = v.near;
    camera.updateProjectionMatrix();
    camera.lookAt(target);
  }

  /** (Re)builds the bins, e.g. after the cellar list has changed. */
  function setData(newBins, categoryOf, bottlesOf) {
    binGroup.traverse(o => { if (o.geometry && !o.isInstancedMesh && o.geometry !== kit.labelGeo && o.geometry !== kit.pegGeo && o.geometry !== kit.longPegGeo) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
    binGroup.clear();
    hasPegs = newBins.some(b => specialKind(b) === 'pegs');
    buildBins(T, binGroup, newBins, categoryOf, bottlesOf, kit);
    renderer.shadowMap.needsUpdate = true;
    render();
  }

  // ---------- Facing a wall ----------

  /**
   * Where the camera must stand to see exactly the bins of a wall view, filling the picture.
   * The "near" distance hides anything between the camera and the wall (the worktop, the door,
   * the opposite wall), so the camera can stand back far enough even in a narrow room.
   */
  function wallPose(view) {
    const r = binsRect(view);
    const halfV = T.MathUtils.degToRad(camera.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
    const d = 1.03 * Math.max((r.h / 2) / Math.tan(halfV), (r.w / 2) / Math.tan(halfH));
    const c = r.centre;
    const n = r.normal;                       // points out of the wall into the room
    return {
      pos: [c[0] + n[0] * d, c[1], c[2] + n[2] * d],
      look: c,
      near: Math.max(0.05, d - ROOM.binDepth - 0.08),
    };
  }

  /** The block of bins a wall view shows: its centre on the bin fronts, size, and facing. */
  function binsRect(view) {
    const cols = view.cols;
    const lo = Math.min(...cols), hi = Math.max(...cols);
    const top = ROOM.plinth + 6 * ROOM.rowHeight;
    if (view.wall === 'Left') {
      const l = ROOM.left;
      const zAt = col => (col === 1 ? l.firstZ : l.firstZ + l.halfWidth + (col - 2) * l.colWidth);
      const z0 = zAt(lo), z1 = zAt(hi) + (hi === 1 ? l.halfWidth : l.colWidth);
      return { centre: [X(ROOM.binDepth), (ROOM.plinth + top) / 2, (z0 + z1) / 2], w: z1 - z0, h: top - ROOM.plinth, normal: [-1, 0, 0] };
    }
    if (view.wall === 'End') {
      const e = ROOM.end;
      return { centre: [X(e.x0 + e.colWidth), (ROOM.plinth + top) / 2, e.face], w: 2 * e.colWidth, h: top - ROOM.plinth, normal: [0, 0, -1] };
    }
    const r = ROOM.right;   // Right: rows 5 and 6 under the worktop, plus the trays and pegs above it
    const yTop = hasPegs ? PEGS.top + 0.06 : ROOM.plinth + 2 * ROOM.rowHeight;
    const z1 = r.farZ - (lo - 9) * r.colWidth, z0 = r.farZ - (hi - 8) * r.colWidth;
    return { centre: [X(r.face), (ROOM.plinth + yTop) / 2, (z0 + z1) / 2], w: z1 - z0, h: yTop - ROOM.plinth, normal: [1, 0, 0] };
  }

  /**
   * Where the bins of a wall view appear on the screen when facing that wall,
   * in CSS pixels relative to the picture: { x, y, w, h }.
   */
  function binsOnScreen(view) {
    const saved = { pos: camera.position.toArray(), look: target.toArray(), near: camera.near };
    setView(wallPose(view));
    camera.updateMatrixWorld();
    const r = binsRect(view);
    const along = r.normal[0] !== 0 ? [0, 0, 1] : [1, 0, 0];    // the direction the wall runs
    const pts = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const p = new T.Vector3(
        r.centre[0] + along[0] * sx * r.w / 2,
        r.centre[1] + sy * r.h / 2,
        r.centre[2] + along[2] * sx * r.w / 2,
      ).project(camera);
      pts.push(p);
    }
    setView(saved);
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const xs = pts.map(p => (p.x + 1) / 2 * W), ys = pts.map(p => (1 - p.y) / 2 * H);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  // ---------- Moving the camera ----------

  let anim = null;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function animate(from, to, done) {
    cancelAnimationFrame(anim);
    const duration = reduceMotion ? 0 : 700;
    const p0 = new T.Vector3(...from.pos), p1 = new T.Vector3(...to.pos);
    const l0 = new T.Vector3(...from.look), l1 = new T.Vector3(...to.look);
    const start = performance.now();
    let frames = 0;
    const step = now => {
      frames++;
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;   // ease in and out
      camera.position.lerpVectors(p0, p1, e);
      target.lerpVectors(l0, l1, e);
      camera.near = from.near + (to.near - from.near) * e;
      camera.updateProjectionMatrix();
      camera.lookAt(target);
      render();
      if (t < 1) { anim = requestAnimationFrame(step); return; }
      // If this device managed fewer than about 20 pictures a second, draw a little less sharply from now on.
      if (duration && frames < duration / 50 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); resize(); }
      if (done) done();
    };
    anim = requestAnimationFrame(step);
  }

  /** Swing from the doorway to face a wall view square-on, then call done. */
  function flyTo(view, done) { animate(DOOR_VIEW, wallPose(view), done); }

  /** Start facing a wall view (no movement). */
  function showWall(view) { setView(wallPose(view)); render(); }

  /** Swing back out from a wall view to the doorway. */
  function flyFrom(view, done) { animate(wallPose(view), DOOR_VIEW, done); }

  /** The picture as it is now, as an image address (for the hand-over to the flat map). */
  function snapshot() {
    render();                                  // must be read straight after drawing
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  // ---------- Tapping a wall ----------

  const raycaster = new T.Raycaster();
  const pointer = new T.Vector2();
  canvas.addEventListener('click', e => {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pickables, true)[0];
    let o = hit && hit.object;
    while (o && !o.userData.wall) o = o.parent;
    if (o) onWall(o.userData.wall);
  });

  /** Moves the drawing into another container (the screen is redrawn on each visit). */
  function attach(newContainer) {
    observer.disconnect();
    container = newContainer;
    container.appendChild(canvas);
    observer.observe(container);
    resize();
  }

  function dispose() {
    cancelAnimationFrame(anim);
    observer.disconnect();
    renderer.dispose();
    canvas.remove();
  }

  resize();
  return {
    setData, flyTo, flyFrom, showWall, binsOnScreen, snapshot, resize, attach, dispose,
    setDoorView: () => { setView(DOOR_VIEW); render(); },
  };
}

// ---------- Building the room ----------

const TOP = ROOM.plinth + 6 * ROOM.rowHeight;        // top of the bins
const EDGE = 0.036;                                  // white frame between openings

/** A few bright panels for the glass and capsules to reflect. */
function makeReflections(T, renderer) {
  const s = new T.Scene();
  s.background = new T.Color(0x3a3028);
  const panel = (c, w, h, x, y, z) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, 0.1), new T.MeshBasicMaterial({ color: c }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  panel(new T.Color(9, 7.4, 5), 3, 0.7, 0, 5, 1);
  panel(new T.Color(5, 4.3, 3.4), 0.6, 4, -5, 1, -2);
  panel(new T.Color(4, 3.6, 3), 0.6, 4, 5, 1, 2);
  panel(new T.Color(1.2, 0.9, 0.6), 6, 6, 0, -5, 0);
  const p = new T.PMREMGenerator(renderer);
  const env = p.fromScene(s, 0.03).texture;
  p.dispose();
  return env;
}

function addLights(T, scene) {
  scene.add(new T.HemisphereLight(0xfff1dc, 0x9a6a40, 0.55));
  const hall = new T.DirectionalLight(0xe8ecff, 0.75);   // daylight coming in from the doorway behind you
  hall.position.set(X(0.7), 1.9, -2); hall.target.position.set(X(0.8), 0.9, 1.5);
  scene.add(hall, hall.target);
  for (const z of [0.95, 1.95]) {                     // the two ceiling downlights
    const l = new T.SpotLight(0xffdcab, 6.5, 0, 1.12, 0.75, 1.6);
    l.position.set(X(0.86), ROOM.ceiling - 0.02, z);
    l.target.position.set(X(0.55), 0, z + 0.12);
    l.castShadow = true;
    l.shadow.mapSize.set(1536, 1536);
    l.shadow.camera.near = 0.1; l.shadow.camera.far = 4;
    l.shadow.bias = -0.0006; l.shadow.normalBias = 0.008; l.shadow.radius = 5;
    scene.add(l, l.target);
  }
}

function addRoomShell(T, scene, pickables) {
  const W = ROOM.width, L = ROOM.length, H = ROOM.ceiling;
  const paint = new T.MeshStandardMaterial({ color: 0xf0e9de, roughness: 0.85, envMapIntensity: 0.25 });
  const add = (geo, mat, x, y, z, shadow = true) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z); m.receiveShadow = true; m.castShadow = shadow;
    scene.add(m); return m;
  };
  const box = (w, h, d, mat, x, y, z, shadow) => add(new T.BoxGeometry(w, h, d), mat, x, y, z, shadow);

  // What a tap can hit: one unseen block per wall, so tapping doesn't test every bottle.
  const tap = (wall, w, h, d, x, y, z) => {
    const m = box(w, h, d, paint, x, y, z, false);
    m.visible = false; m.userData.wall = wall; pickables.push(m);
  };
  tap('Left', ROOM.binDepth, H, L, X(ROOM.binDepth / 2), H / 2, L / 2);
  tap('End', W, H, L - ROOM.end.face, W / 2, H / 2, (L + ROOM.end.face) / 2);
  tap('Right', W - ROOM.right.face, ROOM.right.worktop + 0.04, 1.72, X((W + ROOM.right.face) / 2), 0.44, 1.7);
  tap('Right', 0.02, H, L, X(W), H / 2, L / 2);

  // plaster walls and the space above the bins
  box(0.02, H, L + 0.4, paint, X(-0.01), H / 2, L / 2 - 0.2, false);
  box(0.02, H, L + 0.4, paint, X(W + 0.01), H / 2, L / 2 - 0.2, false);
  box(W, H, 0.02, paint, W / 2, H / 2, L + 0.01, false);

  // oak floor
  const oak = oakTexture(T);
  const floor = add(new T.PlaneGeometry(W, L + 0.6), new T.MeshStandardMaterial({ map: oak, roughness: 0.42, envMapIntensity: 0.35 }), W / 2, 0, L / 2 - 0.3, false);
  floor.rotation.x = -Math.PI / 2;

  // ceiling: the warm glow of the cove strip is painted into it
  const glow = coveTexture(T);
  const ceiling = add(new T.PlaneGeometry(W, L + 0.6),
    new T.MeshStandardMaterial({ color: 0xcfc3b0, roughness: 0.95, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 1.5, envMapIntensity: 0.2 }), W / 2, H, L / 2 - 0.3, false);
  ceiling.rotation.x = Math.PI / 2;
  // the glowing strip itself, tucked along the top of the bins
  const led = new T.MeshBasicMaterial({ color: new T.Color(3.2, 2.0, 0.75) });
  box(0.02, 0.012, ROOM.end.face - 0.35, led, X(0.2), TOP + 0.06, (ROOM.end.face + 0.35) / 2, false);
  box(W - 0.2, 0.012, 0.02, led, X((W + 0.2) / 2), TOP + 0.06, ROOM.end.face + 0.13, false);
  // the access hatch's raised moulding
  const hx0 = 0.5, hx1 = 1.16, hz0 = 0.15, hz1 = 1.5;
  for (const [w, d, x, z] of [[hx1 - hx0, 0.035, (hx0 + hx1) / 2, hz0], [hx1 - hx0, 0.035, (hx0 + hx1) / 2, hz1],
    [0.035, hz1 - hz0, hx0, (hz0 + hz1) / 2], [0.035, hz1 - hz0, hx1, (hz0 + hz1) / 2]]) box(w, 0.022, d, paint, X(x), H - 0.011, z, false);
  // downlights
  const chrome = new T.MeshStandardMaterial({ color: 0xe8e4dc, metalness: 0.7, roughness: 0.3 });
  const lamp = new T.MeshBasicMaterial({ color: new T.Color(4, 3.7, 3.1) });
  for (const z of [1.72, 2.2]) {
    const ring = add(new T.TorusGeometry(0.04, 0.008, 10, 28), chrome, X(0.98), H - 0.004, z, false);
    ring.rotation.x = Math.PI / 2;
    const disc = add(new T.CircleGeometry(0.034, 24), lamp, X(0.98), H - 0.005, z, false);
    disc.rotation.x = Math.PI / 2;
  }

  // cream worktop over the right-hand bins, in three slabs, with a painted end panel by the door
  const r = ROOM.right, nearZ = r.farZ - 4 * r.colWidth, len = L - nearZ;
  const slab = new T.MeshStandardMaterial({ map: stoneTexture(T), roughness: 0.55, envMapIntensity: 0.35 });
  for (let i = 0; i < 4; i++) box(W - r.face + 0.03, 0.036, len / 4 - 0.003, slab, X((r.face - 0.03 + W) / 2), r.worktop + 0.018, nearZ + len / 4 * (i + 0.5));
  box(W - r.face, r.worktop, 0.02, new T.MeshStandardMaterial({ color: 0xb4b9d0, roughness: 0.6 }), X((r.face + W) / 2), r.worktop / 2, nearZ - 0.012);

  // the door, folded back against the right wall, with its brass handle
  const leafMat = new T.MeshStandardMaterial({ map: grooveTexture(T), roughness: 0.38, envMapIntensity: 0.6 });
  box(0.04, 2.0, 0.76, leafMat, X(1.325), 1.0, 0.43);
  const brass = new T.MeshStandardMaterial({ color: 0xb08a4a, metalness: 0.95, roughness: 0.28 });
  box(0.008, 0.22, 0.04, brass, X(1.3), 1.0, 0.74);
  const stem = add(new T.CylinderGeometry(0.009, 0.009, 0.05, 12), brass, X(1.275), 1.05, 0.74);
  stem.rotation.z = Math.PI / 2;
  const lever = add(new T.CapsuleGeometry(0.009, 0.1, 6, 12), brass, X(1.252), 1.045, 0.69);
  lever.rotation.x = Math.PI / 2;

  // the wooden door frame you look through
  const wood = new T.MeshStandardMaterial({ map: walnutTexture(T), roughness: 0.5, envMapIntensity: 0.4 });
  box(0.16, 2.2, 0.1, wood, X(1.285), 1.1, -0.02);
  box(1.6, 0.14, 0.1, wood, X(0.7), 2.04, -0.02);
}

/** Where a bin sits: centre, width, height and which way it faces. */
function binBox(bin) {
  const p = binGridPlace(bin);                       // rows 1 (top) to 6, columns 1 to 12
  const rowTop = p.row - 1, rowBottom = p.rowEnd - 1;
  const col = p.col, colEnd = p.colEnd;
  const height = (rowBottom - rowTop + 1) * ROOM.rowHeight;
  const y = ROOM.plinth + (5 - rowBottom) * ROOM.rowHeight + height / 2;
  const D = ROOM.binDepth, row = p.row;
  if (bin.wall === 'Left') {
    const l = ROOM.left;
    const z0 = col === 1 ? l.firstZ : l.firstZ + l.halfWidth + (col - 2) * l.colWidth;
    const width = col === 1 ? l.halfWidth : (colEnd - col + 1) * l.colWidth;
    return { centre: [X(D / 2), y, z0 + width / 2], width, height, rotY: -Math.PI / 2, row };
  }
  if (bin.wall === 'End') {
    const e = ROOM.end, corner = rowTop >= 4;        // rows 5 and 6: the corner bins
    const x0 = corner ? e.cornerX0 + (col - 7) * e.cornerWidth : e.x0 + (col - 7) * e.colWidth;
    const width = (colEnd - col + 1) * (corner ? e.cornerWidth : e.colWidth);
    return { centre: [X(x0 + width / 2), y, e.face + D / 2], width, height, rotY: Math.PI, row };
  }
  if (bin.wall === 'Right') {
    const r = ROOM.right, z1 = r.farZ - (col - 9) * r.colWidth;
    return { centre: [X(r.face + D / 2), y, z1 - r.colWidth / 2], width: r.colWidth, height, rotY: Math.PI / 2, row };
  }
  return null;
}

function buildBins(T, group, bins, categoryOf, bottlesOf, kit) {
  const placed = [];                                 // every bottle, drawn in one go at the end
  const holes = { Left: [], End: [], Right: [] };
  for (const bin of bins) {
    const special = specialKind(bin);
    if (special) {
      if (special === 'pegs') pegColumn(T, group, bin, bottlesOf(bin.bin), kit, placed);
      else magnumTrays(T, group, bin, bottlesOf(bin.bin), kit, placed);
      continue;
    }
    const b = binBox(bin);
    if (!b) continue;
    const holder = new T.Group();                    // x across the bin, y up, +z into the room
    holder.position.set(...b.centre); holder.rotation.y = b.rotY;
    holder.updateMatrixWorld(true);
    group.add(holder);
    const w = b.width - EDGE, h = b.height - EDGE;
    holes[bin.wall].push({ x: b.centre[0], y: b.centre[1], z: b.centre[2], w, h });
    const kind = String(bin.kind || '');
    const list = bottlesOf(bin.bin);
    const display = /display panel/i.test(kind), wedges = /wedge|double/i.test(kind);
    const lit = display || wedges || b.row % 2 === 0;   // rows 2, 4 and 6 have lights in them
    const depth = display ? 0.15 : ROOM.binDepth - 0.012;
    const mats = lit ? kit.lit : kit.unlit;
    const cubby = new T.Mesh(new T.BoxGeometry(w + 0.004, h + 0.004, depth), [mats.side, mats.side, mats.top, mats.floor, kit.none, mats.back]);
    cubby.position.z = ROOM.binDepth / 2 - depth / 2 - 0.01;
    cubby.receiveShadow = true;
    holder.add(cubby);
    if (display) pinBoard(T, holder, b, list, kit, placed);
    else if (wedges) magnumShelf(T, holder, b, list, kit, placed);
    else stackBottles(T, holder, w, h, list, placed, bin.bin);
    const cat = categoryOf(bin.bin);
    if (kit.strip[cat]) {                            // the readiness light along the bin's front edge
      const s = new T.Mesh(new T.BoxGeometry(w - 0.05, 0.008, 0.005), kit.strip[cat]);
      s.position.set(0, -b.height / 2 + 0.002, ROOM.binDepth / 2 + 0.003);
      holder.add(s);
    }
  }
  addFronts(T, group, holes, kit);
  drawBottles(T, group, placed, kit);
}

/** The white carcass: one smooth front per wall, with a rounded opening cut for each bin. */
function addFronts(T, group, holes, kit) {
  const front = (outline, list, along, pos, rotY) => {
    const s = new T.Shape(outline.map(([a, b]) => new T.Vector2(a, b)));
    for (const o of list) {
      const u = along(o), x0 = u - o.w / 2, x1 = u + o.w / 2, y0 = o.y - o.h / 2, y1 = o.y + o.h / 2, r = 0.022;
      const p = new T.Path();
      p.moveTo(x0 + r, y0); p.lineTo(x1 - r, y0); p.quadraticCurveTo(x1, y0, x1, y0 + r);
      p.lineTo(x1, y1 - r); p.quadraticCurveTo(x1, y1, x1 - r, y1);
      p.lineTo(x0 + r, y1); p.quadraticCurveTo(x0, y1, x0, y1 - r);
      p.lineTo(x0, y0 + r); p.quadraticCurveTo(x0, y0, x0 + r, y0);
      s.holes.push(p);
    }
    const g = new T.ExtrudeGeometry(s, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 5 });
    const m = new T.Mesh(g, kit.frame);
    m.position.set(...pos); m.rotation.y = rotY; m.castShadow = m.receiveShadow = true;
    group.add(m);
  };
  const l = ROOM.left, e = ROOM.end, r = ROOM.right, t = TOP + 0.045, y1 = TOP - ROOM.rowHeight + 0.01;
  const zA = l.firstZ - 0.015, zB = l.firstZ + l.halfWidth - 0.012;
  front([[zA, 0], [e.face, 0], [e.face, t], [zB, t], [zB, y1], [zA, y1]], holes.Left, o => o.z, [X(ROOM.binDepth - 0.014), 0, 0], -Math.PI / 2);
  front([[ROOM.binDepth, 0], [ROOM.width, 0], [ROOM.width, t], [ROOM.binDepth, t]], holes.End, o => X(o.x), [ROOM.width, 0, e.face + 0.014], Math.PI);
  const z0 = r.farZ - 4 * r.colWidth;
  front([[-e.face, 0], [-z0, 0], [-z0, r.worktop], [-e.face, r.worktop]], holes.Right, o => -o.z, [X(r.face + 0.014), 0, 0], Math.PI / 2);
  const lid = (w, d, x, z) => {                      // the tops you can see over
    const m = new T.Mesh(new T.BoxGeometry(w, 0.012, d), kit.frame); m.position.set(x, t, z); m.receiveShadow = true; group.add(m);
  };
  lid(ROOM.binDepth, ROOM.length - zB, X(ROOM.binDepth / 2), (ROOM.length + zB) / 2);
  lid(ROOM.width, ROOM.length - e.face, ROOM.width / 2, (ROOM.length + e.face) / 2);
}

/** Repeatable "random" numbers, so the bottles don't jump about between visits. */
function seeded(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9 | 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
}

const SIZES = { Bordeaux: [1, 1], Burgundy: [1.09, 1], Half: [0.8, 0.8], '50cl': [0.9, 0.9], Magnum: [1.3, 1.2] };
const R0 = 0.037, LEN = 0.3;

/** Lays a bin's bottles down in staggered rows, necks out, one bottle drawn for each one in stock. */
function stackBottles(T, holder, w, h, list, placed, seedText) {
  if (!list.length) return;
  const rnd = seeded(seedText);
  const scale = Math.max(...list.map(b => (SIZES[b.wine.shape] || SIZES.Bordeaux)[0]));
  let r = R0 * scale, rows;
  for (;;) {                                         // squeeze up if a bin holds more than it should
    const per = Math.max(1, Math.floor((w - 0.004) / (2 * r)));
    rows = []; let left = list.length;
    while (left > 0) { const n = Math.min(left, rows.length % 2 && per > 1 && w - 2 * r * per < r ? per - 1 : per); rows.push(n); left -= n; }
    if (2 * r + (rows.length - 1) * r * 1.74 <= h - 0.004 || r < 0.024) break;
    r *= 0.97;
  }
  const per = rows[0] > 1 ? Math.floor((w - 0.004) / (2 * r)) : 1;
  const pitch = per > 1 ? (w - 2 * r - 0.004) / (per - 1) : 0;
  let i = 0;
  rows.forEach((n, row) => {
    for (let k = 0; k < n; k++, i++) {
      const b = list[i], [sw, sl] = SIZES[b.wine.shape] || SIZES.Bordeaux;
      const own = sw * r / (R0 * scale);               // a mixed bin keeps small bottles small
      const shift = row % 2 ? Math.min(pitch / 2, w - 2 * r - pitch * (per - 1) > r ? r : pitch / 2) : 0;
      const x = Math.min(w / 2 - r, -w / 2 + r + 0.002 + k * pitch + shift);
      const y = -h / 2 + r + row * r * 1.74;
      const m = new T.Matrix4().makeRotationFromEuler(new T.Euler(Math.PI / 2 + (rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.03, 0));
      m.scale(new T.Vector3(own, sl, own));
      m.setPosition(x, y - r + own * R0, ROOM.binDepth / 2 - LEN * sl - 0.012 + rnd() * 0.018);
      placed.push({ m: m.premultiply(holder.matrixWorld), wine: b.wine });
    }
  });
}

/** G-2, the pin board: 8 pairs of steel pegs, bottles on their sides with labels out. */
function pinBoard(T, holder, box, bottles, kit, placed) {
  const z = ROOM.binDepth / 2 - 0.16;
  for (let i = 0; i < 8; i++) {
    const c = i % 2, x = (c ? 1 : -1) * box.width * 0.235, y = box.height / 2 - (Math.floor(i / 2) + 0.55) * (box.height / 4.15);
    for (const dx of [-0.075, 0.075]) {
      const peg = new T.Mesh(kit.pegGeo, kit.steel);
      peg.rotation.x = Math.PI / 2; peg.position.set(x + dx, y - (dx * (c ? 1 : -1) > 0 ? 0.024 : 0.044), z + 0.05); peg.castShadow = true;
      holder.add(peg);
    }
    if (!bottles[i]) continue;
    const m = new T.Matrix4().makeRotationZ(c ? -Math.PI / 2 : Math.PI / 2);
    m.setPosition(x + (c ? -1 : 1) * LEN / 2, y, z + 0.062);
    m.premultiply(holder.matrixWorld);
    placed.push({ m, wine: bottles[i].wine });
    addLabel(T, holder.parent, m, bottles[i].wine, kit);
  }
}

/** G-4, the magnum shelf: 8 magnums leaning back in two white trays, labels up. */
function magnumShelf(T, holder, box, bottles, kit, placed) {
  const floor = -box.height / 2 + EDGE / 2, step = (box.width - 0.05) / 8;
  for (const s of [-1, 1]) {
    const tray = new T.Mesh(new T.BoxGeometry(box.width / 2 - 0.035, 0.04, 0.03), kit.frame);
    tray.position.set(s * box.width / 4, floor + 0.02, ROOM.binDepth / 2 - 0.02); tray.castShadow = tray.receiveShadow = true;
    holder.add(tray);
  }
  // Up to 8 bottles lean in one row; more than that stand steeper, in a second row behind.
  const deep = bottles.length > 8;
  for (let i = 0; i < 16 && i < bottles.length; i++) {
    const [w, l] = SIZES[bottles[i].wine.shape] || SIZES.Bordeaux;
    const behind = i >= 8;
    const m = new T.Matrix4().makeRotationX(deep ? -0.55 : -0.82).scale(new T.Vector3(Math.min(w, 1.25), Math.min(l, 1.12), Math.min(w, 1.25)));
    m.setPosition(-box.width / 2 + 0.025 + step * (i % 8 + 0.5), floor + 0.045, ROOM.binDepth / 2 - (deep ? 0.05 : 0.075) - (behind ? 0.095 : 0));
    m.premultiply(holder.matrixWorld);
    placed.push({ m, wine: bottles[i].wine });
    addLabel(T, holder.parent, m, bottles[i].wine, kit);
  }
}

/** Pegs above the worktop: 6 sets up the column, each holding one bottle behind another, labels out. */
function pegColumn(T, group, bin, bottles, kit, placed) {
  const r = ROOM.right, z = r.farZ - (binPos(bin).col - 9 + 0.5) * r.colWidth;
  const holder = new T.Group();                      // x along the wall, +z out into the room
  holder.position.set(X(ROOM.width), 0, z); holder.rotation.y = Math.PI / 2;
  holder.updateMatrixWorld(true);
  group.add(holder);
  const gap = (PEGS.top - PEGS.bottom) / (PEGS.sets - 1 + 0.6);
  for (let s = 0; s < PEGS.sets; s++) {
    const y = PEGS.top - 0.05 - s * gap;
    for (const [dx, dy] of [[-0.075, 0.044], [0.075, 0.024]]) {
      const peg = new T.Mesh(kit.longPegGeo, kit.steel);
      peg.rotation.x = Math.PI / 2; peg.position.set(dx, y - dy, 0.082); peg.castShadow = true;
      holder.add(peg);
    }
    for (let k = 0; k < 2; k++) {
      const b = bottles[s * 2 + k];
      if (!b) continue;
      const m = new T.Matrix4().makeRotationZ(-Math.PI / 2);
      m.setPosition(-LEN / 2, y, 0.05 + k * 0.085);
      m.premultiply(holder.matrixWorld);
      placed.push({ m, wine: b.wine });
      if (k === 1 || !bottles[s * 2 + 1]) addLabel(T, group, m, b.wine, kit);
    }
  }
}

/** The movable magnum trays on the worktop: 3 magnums each, leaning back. Any more stand beside them. */
function magnumTrays(T, group, bin, bottles, kit, placed) {
  const r = ROOM.right, trays = Math.max(1, Math.round(Number(bin.capacity_75cl) / 6)), w = 0.36;
  for (let t = 0; t < trays; t++) {
    const holder = new T.Group();
    holder.position.set(X(ROOM.width - 0.13), r.worktop + 0.036, r.farZ - 0.26 - t * (w + 0.04)); holder.rotation.y = Math.PI / 2;
    holder.updateMatrixWorld(true);
    group.add(holder);
    const base = new T.Mesh(new T.BoxGeometry(w, 0.02, 0.24), kit.frame);
    base.position.y = 0.01;
    const lip = new T.Mesh(new T.BoxGeometry(w, 0.045, 0.02), kit.frame);
    lip.position.set(0, 0.022, 0.12);
    for (const m of [base, lip]) { m.castShadow = m.receiveShadow = true; holder.add(m); }
    for (let i = 0; i < 3; i++) {
      const b = bottles[t * 3 + i];
      if (!b) continue;
      const m = new T.Matrix4().makeRotationX(-0.6).scale(new T.Vector3(1.25, 1.12, 1.25));
      m.setPosition((i - 1) * 0.112, 0.05, 0.055);
      m.premultiply(holder.matrixWorld);
      placed.push({ m, wine: b.wine });
      addLabel(T, group, m, b.wine, kit);
    }
  }
  standingMagnums(T, group, bottles.slice(trays * 3), r.farZ - 0.26 - trays * (w + 0.04) + w / 2 - 0.05, kit, placed);
}

/** Magnums that don't fit in the trays, standing on the worktop next to the last one. */
function standingMagnums(T, group, bottles, startZ, kit, placed) {
  const r = ROOM.right;
  bottles.forEach((b, i) => {
    const m = new T.Matrix4().makeRotationY(Math.PI / 2).scale(new T.Vector3(1.25, 1.12, 1.25));
    m.setPosition(X(ROOM.width - 0.1), r.worktop + 0.037, startZ - i * 0.115);
    placed.push({ m, wine: b.wine });
    addLabel(T, group, m, b.wine, kit);
  });
}

/** A paper label with the wine's own name on it. */
function addLabel(T, group, matrix, wine, kit) {
  const mesh = new T.Mesh(kit.labelGeo, new T.MeshStandardMaterial({ map: labelTexture(T, wine), roughness: 0.75, envMapIntensity: 0.3 }));
  mesh.matrixAutoUpdate = false; mesh.matrix.copy(matrix);
  mesh.receiveShadow = true;
  group.add(mesh);
}

/** Every bottle, drawn as a handful of repeated shapes so a phone can manage 750 of them. */
function drawBottles(T, group, placed, kit) {
  const colour = new T.Color();
  for (const shape of ['Bordeaux', 'Burgundy']) {
    const list = placed.filter(b => (b.wine.shape === 'Burgundy') === (shape === 'Burgundy'));
    if (!list.length) continue;
    const glass = new T.InstancedMesh(kit.bottle[shape], kit.glass, list.length);
    const cap = new T.InstancedMesh(kit.capsule, kit.foil, list.length);
    const end = new T.InstancedMesh(kit.capEnd, kit.foilEnd, list.length);
    list.forEach((b, i) => {
      glass.setMatrixAt(i, b.m); cap.setMatrixAt(i, b.m); end.setMatrixAt(i, b.m);
      glass.setColorAt(i, colour.set(glassColour(b.wine)));
      const c = capsuleColour(b.wine);
      cap.setColorAt(i, colour.set(c)); end.setColorAt(i, colour.set(c));
    });
    for (const m of [glass, cap, end]) { m.castShadow = m !== end; m.receiveShadow = true; m.frustumCulled = false; group.add(m); }
  }
}

function glassColour(w) {
  if (w.colour === 'White') return '#4d5a1c';
  if (w.colour === 'Sweet') return '#8a5a14';
  return w.shape === 'Burgundy' ? '#141a10' : '#0c100d';
}

/** Every bottle of a wine gets the same foil, chosen from colours like those in the room. */
function capsuleColour(w) {
  const sets = {
    Red: ['#8f1420', '#a81c28', '#5e0f18', '#1c1a1c', '#b58a45', '#d9d2c4', '#2a2440', '#7a1a22', '#3a3634'],
    White: ['#e6dfcf', '#cdb068', '#efe9dc', '#9a8f5a', '#c9c4b8'],
    Sweet: ['#c79a3c', '#e3d3a4'], Fortified: ['#15131a', '#6e1420', '#2b2622', '#a37b35'],
  };
  const set = sets[w.colour] || sets.Red;
  return set[Math.floor(seeded(String(w.wine_id) + 'foil')() * set.length)];
}

// ---------- Shared shapes, materials and textures (drawn in code, no image files) ----------

function makeKit(T) {
  const lathe = (pts, n = 16) => new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), n);
  const std = o => new T.MeshStandardMaterial(o);
  const inside = lit => {
    const mat = kind => { const t = shadeTexture(T, lit, kind);
      return std({ color: 0xf3ece1, map: t, side: T.BackSide, roughness: 0.9, envMapIntensity: 0.15, emissive: lit ? 0xffe9d2 : 0x000000, emissiveMap: lit ? t : null, emissiveIntensity: 0.5 }); };
    return { side: mat('side'), back: mat('back'), top: mat('top'), floor: mat('floor') };
  };
  const strip = c => new T.MeshBasicMaterial({ color: c, toneMapped: false });
  const labelGeo = new T.CylinderGeometry(R0 * 1.012, R0 * 1.012, 0.095, 20, 1, true, -1.15, 2.3);
  labelGeo.translate(0, 0.085, 0);
  return {
    lit: inside(true), unlit: inside(false),
    none: new T.MeshBasicMaterial({ visible: false }),
    frame: std({ color: 0xf2ebe0, roughness: 0.72, envMapIntensity: 0.25 }),
    glass: std({ color: 0xffffff, roughness: 0.12, metalness: 0, envMapIntensity: 0.9 }),
    foil: std({ color: 0xffffff, roughness: 0.42, metalness: 0.25, envMapIntensity: 0.8 }),
    foilEnd: std({ color: 0xffffff, map: capTexture(T), roughness: 0.45, metalness: 0.2, envMapIntensity: 0.7 }),
    steel: std({ color: 0xcfcac2, metalness: 0.9, roughness: 0.25 }),
    pegGeo: new T.CylinderGeometry(0.007, 0.007, 0.1, 12),
    longPegGeo: new T.CylinderGeometry(0.006, 0.006, 0.165, 12),
    labelGeo,
    strip: { soon: strip('#35b24a'), well: strip('#f2a516'), notready: strip('#3d86ea') },
    bottle: {
      Bordeaux: lathe([[0, 0.006], [0.03, 0], [R0, 0.006], [R0, 0.178], [0.034, 0.192], [0.022, 0.207], [0.0145, 0.217], [0.0135, 0.235], [0.013, 0.262]]),
      Burgundy: lathe([[0, 0.006], [0.03, 0], [R0, 0.006], [R0, 0.135], [0.0345, 0.155], [0.027, 0.18], [0.019, 0.205], [0.0145, 0.225], [0.013, 0.262]]),
    },
    capsule: lathe([[0.0142, 0.232], [0.0146, 0.236], [0.0146, 0.284], [0.0158, 0.285], [0.0158, 0.298], [0.0145, 0.3]]),
    capEnd: (() => { const g = new T.CircleGeometry(0.0146, 16); g.rotateX(-Math.PI / 2); g.translate(0, 0.3, 0); return g; })(),
  };
}

function canvasTexture(T, w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

/** The soft shading inside a cubby: bright under its light, or shadowed towards the top and back. */
function shadeTexture(T, lit, kind) {
  return canvasTexture(T, 64, 128, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    const stops = kind === 'floor' ? (lit ? ['#d8cbbb', '#efe5d8'] : ['#8d8378', '#cfc5b8'])
      : kind === 'top' ? (lit ? ['#fff8ee', '#fff3e4'] : ['#7d746a', '#a89e92'])
        : lit ? ['#fffaf2', '#f3e6d6', '#cdbba8'] : ['#80766b', '#a59a8d', '#a0958a'];
    stops.forEach((c, i) => grad.addColorStop(i / (stops.length - 1), c));
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    if (kind === 'back') {                           // darker into the corners
      const v = g.createRadialGradient(w / 2, h / 2, 14, w / 2, h / 2, 80);
      v.addColorStop(0, 'rgba(60,40,25,0)'); v.addColorStop(1, `rgba(60,40,25,${lit ? 0.22 : 0.4})`);
      g.fillStyle = v; g.fillRect(0, 0, w, h);
    }
  });
}

function capTexture(T) {
  return canvasTexture(T, 64, 64, g => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64);
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2;
    for (const r of [28, 19]) { g.beginPath(); g.arc(32, 32, r, 0, 7); g.stroke(); }
    g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.arc(32, 32, 9, 0, 7); g.fill();
  });
}

function labelTexture(T, wine) {
  return canvasTexture(T, 384, 256, (g, w, h) => {
    const cream = seeded(String(wine.wine_id))() > 0.35;
    g.fillStyle = cream ? '#f3ecda' : '#dcb964'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#7b6237'; g.lineWidth = 4; g.strokeRect(12, 12, w - 24, h - 24);
    g.fillStyle = '#2a1c16'; g.textAlign = 'center';
    const words = String(wine.name).replace(/\s*\(.*\)/, '').split(' '), lines = [''];
    g.font = '600 40px Georgia, serif';
    for (const word of words) {
      const next = (lines[lines.length - 1] + ' ' + word).trim();
      if (g.measureText(next).width > w - 70 && lines[lines.length - 1]) lines.push(word); else lines[lines.length - 1] = next;
    }
    lines.slice(0, 3).forEach((t, i) => g.fillText(t, w / 2, 82 + i * 44, w - 50));
    g.font = '34px Georgia, serif'; g.fillStyle = '#7a1f2b';
    g.fillText(String(wine.vintage || ''), w / 2, h - 34);
  });
}

function grain(g, x, y, w, h, n, dark, rnd) {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  for (let i = 0; i < n; i++) {
    const gx = x + rnd() * w, a = rnd() * 0.16 + 0.03, wob = (rnd() - 0.5) * 14;
    g.strokeStyle = rnd() > 0.35 ? `rgba(${dark},${a})` : `rgba(255,225,175,${a * 0.8})`;
    g.lineWidth = 0.6 + rnd() * 2;
    g.beginPath(); g.moveTo(gx, y); g.bezierCurveTo(gx + wob, y + h * 0.3, gx - wob, y + h * 0.7, gx + wob * 0.5, y + h); g.stroke();
  }
  g.restore();
}

function oakTexture(T) {
  return canvasTexture(T, 1024, 2560, (g, W, H) => {
    const rnd = seeded('oak floor'), n = 11, pw = W / n;
    const tones = ['#a4702f', '#b27f3b', '#9a6629', '#bb8843', '#a97634', '#b48340'];
    for (let i = 0; i < n; i++) {
      let y = -rnd() * 600;
      while (y < H) {
        const len = 420 + rnd() * 380;
        g.fillStyle = tones[Math.floor(rnd() * tones.length)];
        g.fillRect(i * pw, y, pw, len);
        grain(g, i * pw, y, pw, len, 34, '84,52,18', rnd);
        g.fillStyle = 'rgba(50,26,8,.75)'; g.fillRect(i * pw, y, pw, 2.5);
        y += len;
      }
      g.fillStyle = 'rgba(50,26,8,.65)'; g.fillRect(i * pw, 0, 2.5, H);
    }
  });
}

function walnutTexture(T) {
  return canvasTexture(T, 256, 1024, (g, w, h) => { g.fillStyle = '#84502c'; g.fillRect(0, 0, w, h); grain(g, 0, 0, w, h, 170, '40,18,6', seeded('frame')); });
}

function stoneTexture(T) {
  return canvasTexture(T, 256, 256, (g, w, h) => {
    const rnd = seeded('worktop'); g.fillStyle = '#efe6d3'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${rnd() > 0.5 ? '150,125,90' : '255,250,240'},${rnd() * 0.12})`; g.beginPath(); g.arc(rnd() * w, rnd() * h, rnd() * 9, 0, 7); g.fill(); }
  });
}

function grooveTexture(T) {
  return canvasTexture(T, 512, 512, (g, w, h) => {
    g.fillStyle = '#e9e0cf'; g.fillRect(0, 0, w, h);
    for (let i = 1; i < 7; i++) { g.fillStyle = 'rgba(90,70,45,.5)'; g.fillRect(i * w / 7, 0, 3, h); g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(i * w / 7 + 3, 0, 2, h); }
  });
}

/** The cove strip's yellow glow, washing across the ceiling from above the left and end bins. */
function coveTexture(T) {
  return canvasTexture(T, 256, 512, (g, w, h) => {
    g.fillStyle = '#2b2620'; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    const wash = (x0, y0, x1, y1) => {
      const l = g.createLinearGradient(x0, y0, x1, y1);
      l.addColorStop(0, '#d68a18'); l.addColorStop(0.35, '#7a4a0c'); l.addColorStop(1, '#000');
      g.fillStyle = l; g.fillRect(0, 0, w, h);
    };
    COVE_SIDES(w, h).forEach(s => wash(...s));
  });
}
// where the glow starts and ends on the ceiling picture: the left wall's bins, then the end wall's
const COVE_SIDES = (w, h) => [[w * 0.78, 0, w * 0.35, 0], [0, h * 0.1, 0, h * 0.38]];
