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

const ROWS = 'ABCDEF';

// Looking from the door towards the end wall, three.js puts larger x on the screen's LEFT.
// The measurements above run from the left wall, so X() flips them across the room.
const X = x => ROOM.width - x;

/** The doorway view, as in the photo. */
const DOOR_VIEW = { pos: [X(0.98), 1.62, -0.32], look: [X(0.42), 1.08, 2.9], near: 0.05 };

// The same colours as the flat map: [back of the bin, rim of the bottle ends]
const CAT_COLOURS = {
  soon:     ['#9ccfa4', '#2f7a3a'],
  well:     ['#efcd84', '#a86a00'],
  notready: ['#a9c3ea', '#2a5fa8'],
  empty:    ['#e4dfd8', null],
  unknown:  ['#efe9e1', '#8a7f74'],
};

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
 *   binBottles    – code → one category per bottle (for the pin board and magnum shelf)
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
  renderer.setClearColor(0x2a1f1a);
  const canvas = renderer.domElement;
  canvas.className = 'room-canvas';
  container.appendChild(canvas);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(68, 1, 0.05, 20);
  const target = new T.Vector3();
  setView(DOOR_VIEW);

  addLights(T, scene);
  const pickables = [];        // meshes a tap can hit, each with userData.wall
  addRoomShell(T, scene, pickables);
  const binGroup = new T.Group();
  scene.add(binGroup);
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
    binGroup.clear();
    for (let i = pickables.length - 1; i >= 0; i--) {
      if (pickables[i].userData.isBin) pickables.splice(i, 1);
    }
    for (const bin of newBins) addBin(T, binGroup, pickables, bin, categoryOf(bin.bin), bottlesOf(bin.bin), kit);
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
    const r = ROOM.right;   // Right: only rows E and F, under the worktop
    const yTop = ROOM.plinth + 2 * ROOM.rowHeight;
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
    const step = now => {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;   // ease in and out
      camera.position.lerpVectors(p0, p1, e);
      target.lerpVectors(l0, l1, e);
      camera.near = from.near + (to.near - from.near) * e;
      camera.updateProjectionMatrix();
      camera.lookAt(target);
      render();
      if (t < 1) anim = requestAnimationFrame(step);
      else if (done) done();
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

function addLights(T, scene) {
  scene.add(new T.HemisphereLight(0xfff3df, 0x8a6a4a, 1.6));
  // Two warm ceiling downlights, as in the photo.
  for (const z of [0.9, 2.1]) {
    const light = new T.PointLight(0xffe0b0, 2.2, 0, 1.2);
    light.position.set(X(ROOM.width * 0.55), ROOM.ceiling - 0.1, z);
    scene.add(light);
  }
}

function addRoomShell(T, scene, pickables) {
  const W = ROOM.width, L = ROOM.length, H = ROOM.ceiling;
  const wallMat = new T.MeshLambertMaterial({ color: 0xf4efe7 });

  const plane = (w, h, mat, pos, rotY, wall) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    m.position.set(...pos);
    m.rotation.y = rotY;
    if (wall) { m.userData.wall = wall; pickables.push(m); }
    scene.add(m);
    return m;
  };

  // walls (the tappable ones say which wall they are)
  plane(L, H, wallMat, [X(0), H / 2, L / 2], -Math.PI / 2, 'Left');
  plane(W, H, wallMat, [W / 2, H / 2, L], Math.PI, 'End');
  plane(L, H, wallMat, [X(W), H / 2, L / 2], Math.PI / 2, 'Right');

  // oak floor
  const floor = new T.Mesh(new T.PlaneGeometry(W, L + 0.4), new T.MeshLambertMaterial({ map: oakTexture(T) }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(W / 2, 0, L / 2 - 0.2);
  scene.add(floor);

  // ceiling, with the warm light strip round the edge
  const ceiling = new T.Mesh(new T.PlaneGeometry(W, L + 0.4), new T.MeshBasicMaterial({ color: 0xf6efe2 }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(W / 2, H, L / 2 - 0.2);
  scene.add(ceiling);
  const glow = new T.MeshBasicMaterial({ color: 0xffd98f });
  const strip = (w, d, x, z) => {
    const m = new T.Mesh(new T.BoxGeometry(w, 0.03, d), glow);
    m.position.set(x, H - 0.06, z);
    scene.add(m);
  };
  strip(0.04, L, X(0.03), L / 2);
  strip(W, 0.04, W / 2, L - 0.03);
  strip(0.04, L, X(W - 0.03), L / 2);

  // plinths and the top edge of the bins
  const carcass = new T.MeshLambertMaterial({ color: 0xfbf8f3 });
  const block = (w, h, d, x, y, z, wall) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), carcass);
    m.position.set(x, y, z);
    if (wall) { m.userData.wall = wall; pickables.push(m); }
    scene.add(m);
  };
  const binsTop = ROOM.plinth + 6 * ROOM.rowHeight;
  const D = ROOM.binDepth + 0.02;
  block(D, ROOM.plinth, L, X(D / 2), ROOM.plinth / 2, L / 2, 'Left');
  block(W, ROOM.plinth, L - ROOM.end.face, W / 2, ROOM.plinth / 2, (L + ROOM.end.face) / 2, 'End');
  block(D, 0.05, L, X(D / 2), binsTop + 0.025, L / 2, 'Left');
  block(W, 0.05, L - ROOM.end.face, W / 2, binsTop + 0.025, (L + ROOM.end.face) / 2, 'End');

  // worktop over the right-hand bins
  const r = ROOM.right;
  const nearZ = r.farZ - 4 * r.colWidth;
  const top = new T.Mesh(new T.BoxGeometry(W - r.face + 0.03, 0.04, L - nearZ + 0.02), new T.MeshLambertMaterial({ color: 0xffffff }));
  top.position.set(X((r.face - 0.03 + W) / 2), r.worktop + 0.02, (nearZ + L) / 2);
  top.userData.wall = 'Right';
  pickables.push(top);
  scene.add(top);
  block(W - r.face, ROOM.plinth, L - nearZ, X((r.face + W) / 2), ROOM.plinth / 2, (nearZ + L) / 2, 'Right');

  // the wooden door, open against the right wall, and its frame
  const wood = new T.MeshLambertMaterial({ color: 0x8a5a33 });
  const d = ROOM.door;
  const leaf = new T.Mesh(new T.BoxGeometry(0.045, d.height, d.x1 - d.x0), wood);
  leaf.position.set(X(W - 0.06), d.height / 2, (d.x1 - d.x0) / 2 + 0.02);
  scene.add(leaf);
  for (const x of [d.x0 - 0.04, d.x1 + 0.04]) {
    const post = new T.Mesh(new T.BoxGeometry(0.08, d.height + 0.08, 0.12), wood);
    post.position.set(X(x), (d.height + 0.08) / 2, 0);
    scene.add(post);
  }
}

/** Where a bin sits: centre, width, height and which way it faces. */
function binBox(bin) {
  const rowTop = ROWS.indexOf(bin.row);
  let rowBottom = rowTop;
  let colEnd = Number(bin.col);
  const span = String(bin.spans || '').match(/^([A-F])(\d+)\s*[–-]\s*([A-F])(\d+)$/);
  if (span) { rowBottom = ROWS.indexOf(span[3]); colEnd = Number(span[4]); }
  const col = Number(bin.col);

  const yBottom = ROOM.plinth + (5 - rowBottom) * ROOM.rowHeight;
  const height = (rowBottom - rowTop + 1) * ROOM.rowHeight;
  const y = yBottom + height / 2;
  const D = ROOM.binDepth;

  if (bin.wall === 'Left') {
    const l = ROOM.left;
    const z0 = col === 1 ? l.firstZ : l.firstZ + l.halfWidth + (col - 2) * l.colWidth;
    const width = col === 1 ? l.halfWidth : (colEnd - col + 1) * l.colWidth;
    return { centre: [X(D / 2), y, z0 + width / 2], width, height, rotY: -Math.PI / 2 };
  }
  if (bin.wall === 'End') {
    const e = ROOM.end;
    const corner = rowTop >= 4;                       // rows E and F: the corner bins
    const x0 = corner ? e.cornerX0 + (col - 7) * e.cornerWidth : e.x0 + (col - 7) * e.colWidth;
    const width = (colEnd - col + 1) * (corner ? e.cornerWidth : e.colWidth);
    return { centre: [X(x0 + width / 2), y, e.face + D / 2], width, height, rotY: Math.PI };
  }
  if (bin.wall === 'Right') {
    const r = ROOM.right;
    const z1 = r.farZ - (col - 9) * r.colWidth;       // column 9 at the far end
    return { centre: [X(r.face + D / 2), y, z1 - r.colWidth / 2], width: r.colWidth, height, rotY: Math.PI / 2 };
  }
  return null;
}

/**
 * Draws one bin. Inside its holder, x runs across the bin, y up, and +z points out into the room;
 * the bin's front is at z = binDepth / 2.
 */
function addBin(T, group, pickables, bin, category, bottles, kit) {
  const box = binBox(bin);
  if (!box) return;
  const holder = new T.Group();
  holder.position.set(...box.centre);
  holder.rotation.y = box.rotY;
  holder.userData = { wall: bin.wall, isBin: true, bin: bin.bin };
  pickables.push(holder);

  const kind = String(bin.kind || '');
  if (/display panel/i.test(kind)) addPinBoard(T, holder, box, bottles, kit);
  else if (/wedge|double/i.test(kind)) addMagnumShelf(T, holder, box, bottles, kit);   // the drawing's "double bin" was built as wedges
  else addCubby(T, holder, box, category, kit);

  addFrame(T, holder, box, kit);
  group.add(holder);
}

/**
 * An ordinary bin: an open white cubby. The bottles fill it nearly to the front (as in the
 * photo), so the coloured bottle ends sit just behind the frame, where they show from the door.
 */
function addCubby(T, holder, box, category, kit) {
  const gap = 0.028;
  const w = box.width - gap, h = box.height - gap, d = 0.07;
  const back = kit.backs[category] || kit.backs.unknown;
  // BoxGeometry faces: +x, −x, +y, −y, +z (open front, not drawn from outside), −z (back)
  const cubby = new T.Mesh(new T.BoxGeometry(w, h, d), [kit.side, kit.side, kit.side, kit.side, kit.side, back]);
  cubby.position.z = ROOM.binDepth / 2 - d / 2;
  holder.add(cubby);
}

/** The white frame round the front of a bin. */
function addFrame(T, holder, box, kit) {
  const gap = 0.028;
  const z = ROOM.binDepth / 2;
  const strip = (sw, sh, x, y) => {
    const m = new T.Mesh(new T.BoxGeometry(sw, sh, 0.03), kit.frame);
    m.position.set(x, y, z);
    holder.add(m);
  };
  strip(box.width, gap, 0, box.height / 2 - gap / 2);
  strip(box.width, gap, 0, -box.height / 2 + gap / 2);
  strip(gap, box.height, -box.width / 2 + gap / 2, 0);
  strip(gap, box.height, box.width / 2 - gap / 2, 0);
}

/**
 * B7: the pin board. A lit white panel with 8 pegs in 4 rows of 2. Bottles lie on their sides,
 * labels out, the left-hand ones pointing left and the right-hand ones pointing right (as in the
 * photo). They're stored two deep, so only the front bottle on each peg shows.
 */
function addPinBoard(T, holder, box, bottles, kit) {
  const panelZ = ROOM.binDepth / 2 - 0.12;
  const panel = new T.Mesh(new T.PlaneGeometry(box.width - 0.03, box.height - 0.03), kit.panel);
  panel.position.z = panelZ;
  holder.add(panel);

  const rows = 4, cols = 2;
  const front = bottles.slice(0, rows * cols);           // the front bottle on each peg
  for (let i = 0; i < rows * cols; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    const x = (c === 0 ? -1 : 1) * box.width * 0.22;
    const y = box.height / 2 - (r + 0.5) * (box.height / rows) - 0.01;
    // two silver pegs under each place
    for (const dx of [-0.06, 0.06]) {
      const peg = new T.Mesh(kit.pegGeo, kit.peg);
      peg.rotation.x = Math.PI / 2;
      peg.position.set(x + dx, y - 0.045, panelZ + 0.04);
      holder.add(peg);
    }
    if (i >= front.length) continue;
    const radius = 0.037, bodyHeight = 0.2;
    const b = makeBottle(T, kit, front[i], radius, bodyHeight);
    const length = bottleLength(radius, bodyHeight);
    b.rotation.z = c === 0 ? Math.PI / 2 : -Math.PI / 2;  // lying down, neck outwards, label still to the room
    b.position.set(x + (c === 0 ? length / 2 : -length / 2), y, panelZ + 0.07);
    holder.add(b);
  }
}

/** D7: the shelf of 8 display wedges, with magnums leaning back on them, labels facing out. */
function addMagnumShelf(T, holder, box, bottles, kit) {
  const back = new T.Mesh(new T.PlaneGeometry(box.width - 0.03, box.height - 0.03), kit.panel);
  back.position.z = -ROOM.binDepth / 2 + 0.06;
  holder.add(back);
  const shelfY = -box.height / 2 + 0.03;
  const shelf = new T.Mesh(new T.BoxGeometry(box.width - 0.03, 0.025, ROOM.binDepth - 0.04), kit.frame);
  shelf.position.y = shelfY;
  holder.add(shelf);

  const n = 8;
  const step = (box.width - 0.08) / n;
  for (let i = 0; i < n; i++) {
    const x = -box.width / 2 + 0.04 + step * (i + 0.5);
    const wedge = new T.Mesh(kit.wedgeGeo, kit.frame);
    wedge.position.set(x, shelfY + 0.03, 0.02);
    holder.add(wedge);
    if (i >= bottles.length) continue;
    const b = makeBottle(T, kit, bottles[i], 0.042, 0.18);
    b.position.set(x, shelfY + 0.02, 0.03);
    b.rotation.x = -0.42;                       // leaning back against the wall
    holder.add(b);
  }
}

/** Length of a bottle from makeBottle, base to the top of the neck. */
function bottleLength(radius, bodyHeight) {
  return bodyHeight + radius * 1.4 + radius * 2.6;
}

/**
 * A wine bottle standing up, base at y = 0: dark glass, a cream label facing +z and a capsule
 * coloured by the wine's readiness.
 */
function makeBottle(T, kit, category, radius, bodyHeight) {
  const g = new T.Group();
  const capColour = (CAT_COLOURS[category] || CAT_COLOURS.unknown)[1] || '#8a7f74';
  const body = new T.Mesh(new T.CylinderGeometry(radius, radius, bodyHeight, 18), kit.glass);
  body.position.y = bodyHeight / 2;
  g.add(body);
  const shoulder = new T.Mesh(new T.CylinderGeometry(radius * 0.38, radius, radius * 1.4, 18), kit.glass);
  shoulder.position.y = bodyHeight + radius * 0.7;
  g.add(shoulder);
  const neckH = radius * 2.6;
  const neck = new T.Mesh(new T.CylinderGeometry(radius * 0.36, radius * 0.38, neckH, 12), kit.capsule(capColour));
  neck.position.y = bodyHeight + radius * 1.4 + neckH / 2;
  g.add(neck);
  const label = new T.Mesh(
    new T.CylinderGeometry(radius * 1.02, radius * 1.02, bodyHeight * 0.45, 18, 1, true, -Math.PI / 2.6, (Math.PI * 2) / 2.6),
    kit.label,
  );
  label.position.y = bodyHeight * 0.45;
  g.add(label);
  return g;
}

// ---------- Shared materials and textures (drawn in code, no image files) ----------

function makeKit(T) {
  const capsules = {};
  return {
    side: new T.MeshLambertMaterial({ color: 0xf1ebe2, side: T.BackSide }),
    frame: new T.MeshLambertMaterial({ color: 0xfbf8f3 }),
    panel: new T.MeshLambertMaterial({ color: 0xfffaf2, emissive: 0x3a3226 }),   // softly lit, as in the photo
    glass: new T.MeshLambertMaterial({ color: 0x1d1512 }),
    label: new T.MeshLambertMaterial({ color: 0xf2e8d5, side: T.DoubleSide }),
    peg: new T.MeshLambertMaterial({ color: 0xc9c9c9, emissive: 0x222222 }),
    pegGeo: new T.CylinderGeometry(0.007, 0.007, 0.08, 8),
    wedgeGeo: new T.BoxGeometry(0.05, 0.05, 0.12),
    capsule: colour => (capsules[colour] ||= new T.MeshLambertMaterial({ color: colour })),
    backs: Object.fromEntries(Object.entries(CAT_COLOURS).map(([cat, [fill, rim]]) =>
      [cat, new T.MeshLambertMaterial({ map: bottleEndsTexture(T, fill, rim), side: T.BackSide })])),
  };
}

/** Bottle ends stacked in a diamond, like the bins in the photo. */
function bottleEndsTexture(T, fill, rim) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = fill;
  g.fillRect(0, 0, 256, 256);
  if (rim) {
    const r = 15;
    for (let row = 0; row < 8; row++) {
      const y = 22 + row * 30;
      const offset = row % 2 ? 16 : 0;
      for (let x = 18 + offset; x < 256 - 10; x += 32) {
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = '#2a1c1a'; g.fill();
        g.lineWidth = 5; g.strokeStyle = rim; g.stroke();
      }
    }
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function oakTexture(T) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  const tones = ['#c99a62', '#d4a76d', '#bf8f58', '#cfa067', '#c49561'];
  const plank = 256 / 5;
  for (let i = 0; i < 5; i++) {
    let y = (i * 97) % 512;
    // planks run along the room, each cut into lengths
    for (let k = 0; k < 3; k++) {
      g.fillStyle = tones[(i + k) % tones.length];
      g.fillRect(i * plank, y - 512, plank, 300);
      g.fillRect(i * plank, y, plank, 300);
      y += 300;
    }
    g.fillStyle = 'rgba(80, 50, 20, 0.35)';
    g.fillRect(i * plank, 0, 1.5, 512);
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(1, 2.2);
  return tex;
}
