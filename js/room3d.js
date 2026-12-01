// The 3D wine room (Phase 3), drawn with three.js.
//
// It's only for finding your way around: the camera starts at the doorway, and
// tapping a wall swings the camera round to face it. Then the flat wall map
// (Phase 2) takes over, because tapping small 3D bins is hard on a phone.
// There is no dragging or pinching: everything works with a single tap.
//
// Which bins exist, where, and their colours come from the Bins and Stock tabs.
// Only the room's measurements are written here (from the Spiral Cellars drawing).

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

// ---------- Measurements, in metres (read off the drawing) ----------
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
const flip = ([x, y, z]) => [X(x), y, z];

/** Where the camera looks from, and at, for the doorway and for each wall. */
const VIEWS = Object.fromEntries(Object.entries({   // measured from the left wall, flipped below
  door:  { pos: [0.98, 1.62, -0.32], look: [0.42, 1.08, 2.9] },
  Left:  { pos: [1.30, 1.15, 1.45],  look: [0.0, 1.15, 1.45] },
  End:   { pos: [0.72, 1.15, 0.55],  look: [0.72, 1.15, 2.9] },
  Right: { pos: [0.38, 0.72, 1.70],  look: [1.37, 0.42, 1.70] },
}).map(([k, v]) => [k, { pos: flip(v.pos), look: flip(v.look) }]));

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
 * Builds the room in a container. Returns { setData, flyTo, flyFrom, resize, dispose }.
 * onWall(wall) is called when someone taps a wall ('Left', 'End' or 'Right').
 */
export async function createRoom(container, { binCategory, bins, onWall }) {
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
  setView(VIEWS.door);

  addLights(T, scene);
  const pickables = [];        // meshes a tap can hit, each with userData.wall
  addRoomShell(T, scene, pickables);
  const binGroup = new T.Group();
  scene.add(binGroup);
  const textures = makeBinTextures(T);
  setData(bins, binCategory);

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
    camera.lookAt(target);
  }

  /** (Re)builds the bins, e.g. after the cellar list has changed. */
  function setData(newBins, categoryOf) {
    binGroup.clear();
    for (let i = pickables.length - 1; i >= 0; i--) {
      if (pickables[i].userData.isBin) pickables.splice(i, 1);
    }
    for (const bin of newBins) addBin(T, binGroup, pickables, bin, categoryOf(bin.bin), textures);
    render();
  }

  // ---------- Moving the camera ----------

  let anim = null;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function animate(from, to, done) {
    cancelAnimationFrame(anim);
    const duration = reduceMotion ? 0 : 600;
    const p0 = new T.Vector3(...from.pos), p1 = new T.Vector3(...to.pos);
    const l0 = new T.Vector3(...from.look), l1 = new T.Vector3(...to.look);
    const start = performance.now();
    const step = now => {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;   // ease in and out
      camera.position.lerpVectors(p0, p1, e);
      target.lerpVectors(l0, l1, e);
      camera.lookAt(target);
      render();
      if (t < 1) anim = requestAnimationFrame(step);
      else if (done) done();
    };
    anim = requestAnimationFrame(step);
  }

  /** Swing from the doorway to face a wall square-on, then call done. */
  function flyTo(wall, done) { animate(VIEWS.door, VIEWS[wall], done); }

  /** Swing back out from a wall to the doorway view. */
  function flyFrom(wall) {
    if (VIEWS[wall]) animate(VIEWS[wall], VIEWS.door);
    else { setView(VIEWS.door); render(); }
  }

  // ---------- Tapping a wall ----------

  const raycaster = new T.Raycaster();
  const pointer = new T.Vector2();
  canvas.addEventListener('click', e => {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pickables, false)[0];
    if (hit && hit.object.userData.wall) onWall(hit.object.userData.wall);
  });

  function dispose() {
    cancelAnimationFrame(anim);
    observer.disconnect();
    renderer.dispose();
    canvas.remove();
  }

  /** Moves the drawing into another container (the screen is redrawn on each visit). */
  function attach(newContainer) {
    observer.disconnect();
    container = newContainer;
    container.appendChild(canvas);
    observer.observe(container);
    resize();
  }

  resize();
  return { setData, flyTo, flyFrom, resize, attach, dispose, setDoorView: () => { setView(VIEWS.door); render(); } };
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

  // the top of the bins on the left and end walls
  const carcass = new T.MeshLambertMaterial({ color: 0xfbf8f3 });
  const block = (w, h, d, x, y, z, wall) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), carcass);
    m.position.set(x, y, z);
    if (wall) { m.userData.wall = wall; pickables.push(m); }
    scene.add(m);
  };
  const binsTop = ROOM.plinth + 6 * ROOM.rowHeight;
  block(ROOM.binDepth + 0.02, ROOM.plinth, L, X((ROOM.binDepth + 0.02) / 2), ROOM.plinth / 2, L / 2, 'Left');    // plinths
  block(W, ROOM.plinth, L - ROOM.end.face, W / 2, ROOM.plinth / 2, (L + ROOM.end.face) / 2, 'End');
  block(ROOM.binDepth + 0.02, 0.05, L, X((ROOM.binDepth + 0.02) / 2), binsTop + 0.025, L / 2, 'Left');           // top edges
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
 * A bin is an open white cubby. The bottles fill it nearly to the front (as in the photo),
 * so the coloured bottle ends sit just behind the frame, where they show even from the doorway.
 */
function addBin(T, group, pickables, bin, category, textures) {
  const box = binBox(bin);
  if (!box) return;
  const gap = 0.028;                                 // the white frame between bins
  const w = box.width - gap, h = box.height - gap, d = 0.07;     // depth of the visible part, in front of the bottles
  const side = new T.MeshLambertMaterial({ color: 0xf1ebe2, side: T.BackSide });
  const back = new T.MeshLambertMaterial({ map: textures[category] || textures.unknown, side: T.BackSide });
  // BoxGeometry faces: +x, −x, +y, −y, +z (open front, not drawn from outside), −z (back)
  const cubby = new T.Mesh(new T.BoxGeometry(w, h, d), [side, side, side, side, side, back]);
  const holder = new T.Group();
  holder.position.set(...box.centre);
  holder.rotation.y = box.rotY;
  cubby.userData = { wall: bin.wall, isBin: true, bin: bin.bin };
  cubby.position.z = ROOM.binDepth / 2 - d / 2;        // pushed up to the front of the bin
  holder.add(cubby);

  // front frame strips
  const frameMat = new T.MeshLambertMaterial({ color: 0xfbf8f3 });
  const strip = (sw, sh, x, y) => {
    const m = new T.Mesh(new T.BoxGeometry(sw, sh, 0.03), frameMat);
    m.position.set(x, y, ROOM.binDepth / 2);
    m.userData = { wall: bin.wall, isBin: true };
    pickables.push(m);
    holder.add(m);
  };
  strip(box.width, gap, 0, box.height / 2 - gap / 2);
  strip(box.width, gap, 0, -box.height / 2 + gap / 2);
  strip(gap, box.height, -box.width / 2 + gap / 2, 0);
  strip(gap, box.height, box.width / 2 - gap / 2, 0);

  pickables.push(cubby);
  group.add(holder);
}

// ---------- Textures drawn in code (no image files) ----------

function makeBinTextures(T) {
  const out = {};
  for (const [cat, [fill, rim]] of Object.entries(CAT_COLOURS)) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = fill;
    g.fillRect(0, 0, 256, 256);
    if (rim) {
      // bottle ends stacked in a diamond, like the bins in the photo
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
    out[cat] = tex;
  }
  return out;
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
