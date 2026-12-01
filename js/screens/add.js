// Add a wine (admin only, after the PIN in Settings): a new purchase of a wine already in
// the list, or a brand-new wine. Three steps: which wine → (new wine details) → where and how many.

import { app, setState } from '../app.js';
import * as store from '../store.js';
import { wineTitle, wineByline, plain, suggestBins, describeBin, normaliseBinCode, binExample, newStyleCodes, bottles } from '../rules.js';
import { esc, show, on, go, topBar, busyButton, messageBox } from '../ui.js';

const BOTTLES = [   // [label, size_cl, shape]
  ['75cl, Bordeaux shape', 75, 'Bordeaux'],
  ['75cl, Burgundy shape', 75, 'Burgundy'],
  ['Half (37.5cl)', 37.5, 'Half'],
  ['50cl', 50, '50cl'],
  ['Magnum (150cl)', 150, 'Magnum'],
];

let draft = null;

function fresh() {
  return { step: 'which', query: '', wine_id: '', wine: null, location: 'Cellar', bin: '', qty: 1, due: '', error: '' };
}

export function addScreen() {
  if (!app.adminPin) { go('#/settings'); return; }
  if (!draft) draft = fresh();
  if (draft.step === 'which') return whichStep();
  if (draft.step === 'new') return newStep();
  return whereStep();
}

// ---------- 1. Which wine ----------

function whichStep() {
  show(`
    ${topBar('Add a wine', '#/menu')}
    <label class="field-label" for="q">Is it a wine you already have? Search all wines</label>
    <input id="q" class="search" type="search" autocomplete="off" autocorrect="off" autocapitalize="off"
           spellcheck="false" value="${esc(draft.query)}" placeholder="Name, producer or year">
    <div id="results" class="results"></div>
    <div class="actions"><button class="btn btn-secondary js-new">It's a new wine</button></div>
  `);
  const input = document.getElementById('q');
  const results = () => {
    const words = plain(draft.query).split(/\s+/).filter(Boolean);
    const box = document.getElementById('results');
    if (!words.length) { box.innerHTML = ''; return; }
    const found = app.data.wines.filter(w =>
      words.every(word => plain([w.name, w.producer, w.vintage, w.appellation, w.region].join(' ')).includes(word))).slice(0, 30);
    box.innerHTML = found.map(w => `
      <button class="card" data-pick="${esc(w.wine_id)}">
        <span class="card-title">${esc(wineTitle(w))}</span>
        ${wineByline(w) ? `<span class="card-quiet">${esc(wineByline(w))}</span>` : ''}
        <span class="card-quiet">${esc(w.wine_id)} · ${esc(w.size_cl)}cl</span>
      </button>`).join('') || '<p class="quiet">No match – if it\'s new, use the button below.</p>';
    box.querySelectorAll('[data-pick]').forEach(el => el.addEventListener('click', () => {
      draft.wine_id = el.dataset.pick;
      draft.wine = null;
      draft.step = 'where';
      addScreen();
    }));
  };
  input.addEventListener('input', () => { draft.query = input.value; results(); });
  results();
  on('.js-new', () => { draft.step = 'new'; draft.wine_id = ''; draft.wine ||= { colour: 'Red', group: '', bottle: 0 }; addScreen(); });
}

// ---------- 2. A new wine's details ----------

function newStep() {
  const w = draft.wine;
  const groups = [...new Set(app.data.wines.map(x => x.group).filter(Boolean))].sort();
  const field = (id, label, value = '', type = 'text', extra = '') => `
    <label class="field-label" for="${id}">${label}</label>
    <input id="${id}" class="search" type="${type}" value="${esc(value)}" autocomplete="off" ${extra}>`;
  const select = (id, label, options, value) => `
    <label class="field-label" for="${id}">${label}</label>
    <select id="${id}" class="search">
      ${options.map(([v, text]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(text)}</option>`).join('')}
    </select>`;

  show(`
    ${topBar('New wine', '#/menu')}
    ${messageBox(draft.error)}
    ${field('name', 'Name (required)', w.name)}
    ${field('producer', 'Producer', w.producer)}
    ${field('vintage', 'Vintage (leave empty if non-vintage)', w.vintage, 'number', 'inputmode="numeric"')}
    ${select('colour', 'Colour', ['Red', 'White', 'Sweet', 'Fortified'].map(c => [c, c]), w.colour)}
    ${select('group', 'Group (where it lives in the room)', [['', 'Choose…'], ...groups.map(g => [g, g])], w.group)}
    ${select('bottle', 'Bottle', BOTTLES.map((b, i) => [i, b[0]]), w.bottle)}
    ${field('drink_from', 'Drink from (year)', w.drink_from, 'number', 'inputmode="numeric"')}
    ${field('drink_to', 'Drink by (year)', w.drink_to, 'number', 'inputmode="numeric"')}
    ${field('appellation', 'Appellation', w.appellation)}
    ${field('region', 'Region', w.region)}
    ${field('country', 'Country', w.country)}
    ${field('supplier', 'Supplier', w.supplier)}
    ${field('price', 'Price per bottle (£)', w.price, 'number', 'inputmode="decimal" step="0.01"')}
    <div class="actions">
      <button class="btn btn-go js-next">Next: where is it going?</button>
      <button class="btn btn-secondary js-back-which">Back</button>
    </div>
  `);

  const read = () => {
    for (const id of ['name', 'producer', 'vintage', 'colour', 'group', 'bottle', 'drink_from', 'drink_to',
      'appellation', 'region', 'country', 'supplier', 'price']) {
      w[id] = document.getElementById(id).value.trim();
    }
  };
  on('.js-back-which', () => { read(); draft.step = 'which'; draft.error = ''; addScreen(); });
  on('.js-next', () => {
    read();
    if (!w.name) draft.error = 'The wine needs a name.';
    else if (!w.group) draft.error = 'Choose a group, so the app knows which bins suit it.';
    else draft.error = '';
    if (!draft.error) draft.step = 'where';
    addScreen();
  });
}

/** The wine as the API wants it, from the form. */
function newWineFields(w) {
  const [, size, shape] = BOTTLES[Number(w.bottle) || 0];
  return {
    name: w.name, producer: w.producer, vintage: w.vintage ? Number(w.vintage) : '',
    colour: w.colour, group: w.group, size_cl: size, shape,
    drink_from: w.drink_from ? Number(w.drink_from) : '', drink_to: w.drink_to ? Number(w.drink_to) : '',
    appellation: w.appellation, region: w.region, country: w.country, supplier: w.supplier,
    price_per_bottle_gbp: w.price === '' ? '' : Number(w.price),
  };
}

// ---------- 3. Where, and how many ----------

function whereStep() {
  const wine = draft.wine_id
    ? app.data.winesById[draft.wine_id]
    : Object.assign({ wine_id: '' }, newWineFields(draft.wine));
  const title = wineTitle(wine);
  const places = [['Cellar', 'In the cellar'], ['Reserves', 'Reserves'], ['En Barrique', 'En barrique']];
  const suggestions = draft.location === 'Cellar' ? suggestBins(wine, draft.qty, app.data) : [];

  show(`
    ${topBar('Add a wine', '#/menu')}
    <section class="wine-head"><h1 class="wine-name">${esc(title)}</h1>
      <p class="wine-sub">${esc(draft.wine_id ? `${wineByline(wine) || ''} · ${draft.wine_id}` : 'New wine')}</p></section>

    <h2>Where is it?</h2>
    <div class="segmented" role="group" aria-label="Where">
      ${places.map(([v, t]) => `<button class="btn ${draft.location === v ? 'is-on' : ''}" data-loc="${v}">${t}</button>`).join('')}
    </div>

    <h2>How many bottles?</h2>
    <div class="stepper">
      <button class="btn btn-step js-minus" aria-label="One fewer" ${draft.qty <= 1 ? 'disabled' : ''}>–</button>
      <span class="stepper-value">${esc(bottles(draft.qty))}</span>
      <button class="btn btn-step js-plus" aria-label="One more">+</button>
    </div>

    ${draft.location === 'Cellar' ? `
      <h2>Which bin?</h2>
      ${suggestions.map(s => `
        <button class="btn btn-choice ${draft.bin === s.bin ? 'is-on' : ''}" data-bin="${esc(s.bin)}">
          <span>${esc(describeBin(s.bin, app.data.binsByCode))}<br>
          <span class="quiet">${s.free} free${s.sameWine ? ' · this wine is already here' : ''}</span></span>
        </button>`).join('') || `<p class="quiet">No ${esc(wine.group)} bin has room – type any bin.</p>`}
      <label class="field-label" for="bin">Or type the bin code</label>
      <input id="bin" class="search bin-input" type="text" autocapitalize="characters" autocomplete="off"
             spellcheck="false" maxlength="4" value="${esc(draft.bin)}">` : ''}
    ${draft.location === 'En Barrique' ? `
      <label class="field-label" for="due">When is it due? (for example: Summer 2027)</label>
      <input id="due" class="search" type="text" value="${esc(draft.due)}" autocomplete="off">` : ''}

    ${messageBox(draft.error)}
    <div class="actions">
      <button class="btn btn-go js-save">Add ${esc(bottles(draft.qty))}</button>
      <button class="btn btn-secondary js-start-over">Start again</button>
    </div>
  `);

  const keep = () => {
    const bin = document.getElementById('bin');
    if (bin) draft.bin = bin.value.trim().toUpperCase();
    const due = document.getElementById('due');
    if (due) draft.due = due.value.trim();
  };
  on('[data-loc]', e => { keep(); draft.location = e.currentTarget.dataset.loc; draft.error = ''; addScreen(); });
  on('.js-minus', () => { keep(); draft.qty = Math.max(1, draft.qty - 1); addScreen(); });
  on('.js-plus', () => { keep(); draft.qty += 1; addScreen(); });
  on('[data-bin]', e => { draft.bin = e.currentTarget.dataset.bin; draft.error = ''; addScreen(); });
  on('.js-start-over', () => { draft = fresh(); addScreen(); });

  on('.js-save', async e => {
    keep();
    const fields = { pin: app.adminPin, location: draft.location, qty: draft.qty };
    if (draft.wine_id) fields.wine_id = draft.wine_id;
    else fields.wine = newWineFields(draft.wine);
    if (draft.location === 'Cellar') {
      const code = normaliseBinCode(draft.bin, app.data.bins);
      if (!code) {
        const ex = binExample(app.data.bins);
        draft.error = !draft.bin ? 'Choose or type a bin first.'
          : newStyleCodes(app.data.bins) && !draft.bin.includes('-') ? `Bin codes have a dash now: type it like ${ex}.`
          : `There's no bin called "${draft.bin}". Bin codes look like ${ex}.`;
        addScreen();
        return;
      }
      fields.bin = code;
    }
    if (draft.location === 'En Barrique') fields.delivery_due = draft.due;

    const restore = busyButton(e.currentTarget);
    try {
      const reply = await store.send('added', fields);
      setState(reply.state);
      app.last = {
        action: 'added', wine_id: reply.wine_id, qty: draft.qty, log_id: reply.log_id,
        toLocation: draft.location, toBin: fields.bin || '',
      };
      draft = null;
      go('#/done');
    } catch (err) {
      restore();
      draft.error = err.message;
      addScreen();
    }
  });
}
