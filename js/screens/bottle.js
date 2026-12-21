// The bottle screen: what the wine is, where it is, and the things you can do with it.
//
//   In the cellar:          Drunk · Moved to… · Gave away
//   In reserves/en barrique: Arrived in cellar · Sent to storage (en barrique only)
//   Admin (PIN in Settings): Correct a count
//
// A change goes through small steps on this same screen:
//   which one (only if there's a choice) → how many → (for a move) which bin → save.

import { app, setState } from '../app.js';
import * as store from '../store.js';
import {
  wineTitle, wineByline, readinessCode, READINESS_WORDS, describeBin, sumQty, bottles,
  normaliseBinCode, binExample, newStyleCodes, freeSpace, slotFor, placeWords, suggestBins,
} from '../rules.js';
import { esc, show, on, go, busyButton, messageBox } from '../ui.js';
import { starsHtml, day } from './ratings.js';
import { RATING_WORDS } from '../rules.js';

const inCellar = s => s.location === 'Cellar';
const inStorage = s => s.location === 'Reserves' || s.location === 'En Barrique';

/** What each change is called, which stock rows it applies to, and whether it needs a bin. */
const ACTIONS = {
  drunk:           { button: 'Drunk', verb: 'drunk', rows: inCellar },
  moved:           { button: 'Moved to…', verb: 'moved', rows: inCellar, needsBin: true },
  gave_away:       { button: 'Gave away', verb: 'given away', rows: inCellar },
  arrived:         { button: 'Arrived in cellar', verb: 'arrived', rows: inStorage, needsBin: true },
  sent_to_storage: { button: 'Sent to storage', verb: 'sent to storage', rows: s => s.location === 'En Barrique' },
  adjusted:        { button: 'Correct a count', verb: 'counted', rows: () => true, admin: true },
};

let flow = null;   // the change in progress, or null

export function bottleScreen(wineId) {
  flow = null;
  // Coming back from choosing a bin on the map: carry on with the move.
  const pick = app.pick;
  if (pick && pick.wineId === wineId) {
    app.pick = null;
    flow = pick.flow;
    if (pick.chosen) {
      flow.toBin = pick.chosen;
      flow.error = '';
      afterBinChosen(app.data.winesById[wineId]);
    }
  }
  draw(wineId);
}

function stockRows(wineId) {
  const order = { Cellar: 0, Reserves: 1, 'En Barrique': 2, Check: 3 };
  return (app.data.stockByWine[wineId] || []).slice().sort((a, b) =>
    order[a.location] - order[b.location] || String(a.bin).localeCompare(String(b.bin), 'en', { numeric: true }));
}

/** Once the bin to move to is known: check it, then ask to confirm (or warn that it looks full). */
function afterBinChosen(wine) {
  if (flow.toBin === flow.row.bin && flow.row.location === 'Cellar') {
    flow.step = 'to';
    flow.error = `${flow.qty === 1 ? 'It is' : 'They are'} already in bin ${flow.toBin}.`;
    return;
  }
  const needed = flow.qty * slotFor(wine, app.data.settings);
  flow.step = needed > freeSpace(flow.toBin, app.data) ? 'full' : 'confirm';
}

function draw(wineId) {
  const data = app.data;
  const wine = data.winesById[wineId];
  if (!wine) {
    show(`${header()}<p>That wine isn't in the list. Press Back.</p>`);
    bindBack();
    return;
  }

  const rows = stockRows(wineId);
  const cellar = rows.filter(inCellar);
  const elsewhere = rows.filter(s => !inCellar(s));
  const code = readinessCode(wine, data.settings);
  const windowText = wine.drink_from && wine.drink_to
    ? (wine.drink_from === wine.drink_to ? `Best drunk in ${wine.drink_from}` : `Best drunk ${wine.drink_from} to ${wine.drink_to}`)
    : '';

  const about = `
    <section class="wine-head">
    <h1 class="wine-name">${esc(wine.name)}</h1>
    <p class="wine-sub">${esc([wine.vintage || 'Non-vintage', wineByline(wine) || wine.region].filter(Boolean).join(' · '))}</p>
    ${code ? `<p class="chip chip-${code}">${esc(READINESS_WORDS[code])}</p>` : ''}
    ${windowText ? `<p class="quiet">${esc(windowText)}</p>` : ''}
    </section>`;

  const list = items => `<ul class="bin-list">${items.map(s => `
    <li><strong>${esc(placeWords(s, data))}</strong><br>${esc(bottles(Number(s.qty)))}</li>`).join('')}</ul>`;

  const where = `
    ${cellar.length ? `<h2>In the cellar: ${esc(bottles(sumQty(cellar)))}</h2>${list(cellar)}` : '<h2>None in the cellar</h2>'}
    ${elsewhere.length ? `<h2>Elsewhere: ${esc(bottles(sumQty(elsewhere)))}</h2>${list(elsewhere)}` : ''}`;

  // Past ratings of this wine (from the copy of the drinking history kept on the device).
  const rated = store.cachedDrinks()
    .filter(d => d.wine_id === wineId && Number(d.rating) >= 1)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 5);
  const ratings = rated.length ? `
    <h2>Your ratings</h2>
    <ul class="bin-list">${rated.map(d => `
      <li><span class="stars-line">${starsHtml(d.rating)}</span><br><span class="quiet">${esc(d.user || '')}, ${esc(day(d.timestamp))}</span></li>`).join('')}
    </ul>` : '';

  show(`
    ${header()}
    ${about}
    ${where}
    ${ratings}
    <div id="flow">${flowHtml(wine, rows)}</div>
    ${flow ? '' : `<button class="btn btn-secondary js-rate-wine">★ Rate this wine</button>`}
  `);
  bindBack();
  bindFlow(wine, rows);
}

function header() {
  return `<header class="top-bar"><button class="btn btn-back js-back">‹ Back</button></header>`;
}

function bindBack() {
  on('.js-back', () => {
    if (flow) { flow = null; draw(location.hash.split('/').pop()); return; }   // first, cancel a change in progress
    if (history.length > 1) history.back(); else go('#/');
  });
}

// ---------- The steps of a change ----------

/** The buttons for the changes that make sense for this wine. */
function startButtons(rows) {
  const available = Object.entries(ACTIONS)
    .filter(([, a]) => (!a.admin || app.adminPin) && rows.some(a.rows))
    .map(([id]) => id);
  if (!available.length) return '';
  const primary = available.includes('drunk') ? 'drunk' : available[0];
  return `
    <div class="actions">
      ${available.map(id => `
        <button class="btn ${id === primary ? 'btn-primary' : 'btn-secondary'} btn-huge" data-start="${id}">${esc(ACTIONS[id].button)}</button>`).join('')}
    </div>`;
}

function flowHtml(wine, rows) {
  if (!flow) return startButtons(rows);

  // Rating on its own: stars only, no bottles taken out.
  if (flow.action === 'rated') {
    return `
      <section class="step">
        <h2>How good is it? <span class="quiet">(no bottles are taken out)</span></h2>
        <div class="ratings">
          ${[5, 4, 3, 2, 1].map(n => `
            <button class="btn btn-rating" data-rate-wine="${n}" aria-label="${n} stars, ${RATING_WORDS[n]}">
              <span class="rating-stars" aria-hidden="true">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>
              <span>${RATING_WORDS[n]}</span>
            </button>`).join('')}
        </div>
        ${messageBox(flow.error)}
        <button class="btn btn-secondary js-cancel">Cancel</button>
      </section>`;
  }

  const a = ACTIONS[flow.action];
  const cancel = `<button class="btn btn-secondary js-cancel">Cancel</button>`;
  const error = messageBox(flow.error);
  const choices = rows.filter(a.rows);

  if (flow.step === 'bin') {
    return `
      <section class="step">
        <h2>${esc(a.button)} – which ones?</h2>
        ${choices.map(s => `
          <button class="btn btn-choice" data-bin-row="${esc(s.stock_id)}">
            ${esc(placeWords(s, app.data))} <span class="quiet">(${esc(bottles(Number(s.qty)))})</span>
          </button>`).join('')}
        ${cancel}
      </section>`;
  }

  const row = flow.row;
  const from = row.location === 'Cellar' ? `from ${row.bin}` : row.location === 'Reserves' ? 'from reserves' : 'from en barrique';

  if (flow.action === 'adjusted') {
    return `
      <section class="step">
        <h2>How many are really there? <span class="quiet">(${esc(placeWords(row, app.data))})</span></h2>
        ${stepper(flow.qty, 0, 9999, true)}
        ${error}
        <button class="btn btn-go js-save" ${flow.qty === Number(row.qty) ? 'disabled' : ''}>Set the count to ${flow.qty}</button>
        ${cancel}
      </section>`;
  }

  const max = Number(row.qty);
  if (flow.step === 'qty') {
    return `
      <section class="step">
        <h2>How many bottles ${a.needsBin ? `are ${esc(a.verb === 'arrived' ? 'arriving' : 'moving')} ${esc(from)}` : esc(a.verb)}?</h2>
        ${stepper(flow.qty, 1, max)}
        ${error}
        ${a.needsBin
          ? `<button class="btn btn-go js-next">Next</button>`
          : `<button class="btn btn-go js-save">${esc(a.button)} – ${esc(bottles(flow.qty))} ${esc(from)}</button>`}
        ${cancel}
      </section>`;
  }

  if (flow.step === 'to') {
    const suggestions = flow.action === 'arrived' ? suggestBins(wine, flow.qty, app.data) : [];
    return `
      <section class="step">
        <h2>Which bin ${flow.qty === 1 ? 'is it' : 'are they'} going to?</h2>
        ${suggestions.length ? `
          <p class="quiet">Suggested for ${esc(wine.group)}:</p>
          ${suggestions.map(s => `
            <button class="btn btn-choice" data-suggest="${esc(s.bin)}">
              <span>${esc(describeBin(s.bin, app.data.binsByCode))}<br>
              <span class="quiet">${s.free} free${s.sameWine ? ' · this wine is already here' : ''}</span></span>
            </button>`).join('')}` : ''}
        ${flow.action === 'arrived' && !suggestions.length ? `<p class="quiet">No ${esc(wine.group)} bin has room for ${flow.qty === 1 ? 'it' : 'them'} – choose one on the map.</p>` : ''}
        <button class="btn btn-primary btn-huge js-pick-map">Choose on the map</button>
        <label class="field-label" for="to-bin">Or type the bin code, for example ${binExample(app.data.bins)}</label>
        <input id="to-bin" class="search bin-input" type="text" autocomplete="off" autocorrect="off"
               autocapitalize="characters" spellcheck="false" maxlength="4" enterkeyhint="done"
               value="${esc(flow.toBin)}">
        ${error}
        <button class="btn btn-go js-check-bin">${flow.action === 'arrived' ? 'Put' : 'Move'} ${esc(bottles(flow.qty))} in this bin</button>
        ${cancel}
      </section>`;
  }

  const verb = flow.action === 'arrived' ? 'Put' : 'Move';
  if (flow.step === 'confirm') {
    return `
      <section class="step">
        <h2>${verb} ${esc(bottles(flow.qty))} ${esc(from)} in ${esc(flow.toBin)}?</h2>
        <p>${esc(describeBin(flow.toBin, app.data.binsByCode))}</p>
        ${error}
        <button class="btn btn-go js-save">Yes, ${verb.toLowerCase()} ${flow.qty === 1 ? 'it' : 'them'} in ${esc(flow.toBin)}</button>
        <button class="btn btn-secondary js-other-bin">No, choose another bin</button>
      </section>`;
  }

  if (flow.step === 'full') {
    return `
      <section class="step">
        ${messageBox(`Bin ${flow.toBin} looks full – put ${flow.qty === 1 ? 'it' : 'them'} there anyway?`, 'warn')}
        ${error}
        <button class="btn btn-go js-save">Yes, put ${flow.qty === 1 ? 'it' : 'them'} in ${esc(flow.toBin)}</button>
        <button class="btn btn-secondary js-other-bin">No, choose another bin</button>
      </section>`;
  }
  return '';
}

/** – n + buttons. For a count, the number is shown on its own ("4") rather than "4 bottles". */
function stepper(value, min, max, plain = false) {
  return `
    <div class="stepper">
      <button class="btn btn-step js-minus" aria-label="One fewer" ${value <= min ? 'disabled' : ''}>–</button>
      <span class="stepper-value" aria-live="polite">${esc(plain ? String(value) : bottles(value))}</span>
      <button class="btn btn-step js-plus" aria-label="One more" ${value >= max ? 'disabled' : ''}>+</button>
    </div>`;
}

function bindFlow(wine, rows) {
  const redraw = () => draw(wine.wine_id);

  on('[data-start]', e => {
    const action = e.currentTarget.dataset.start;
    const choices = rows.filter(ACTIONS[action].rows);
    const row = choices.length === 1 ? choices[0] : null;
    flow = {
      action, row, toBin: '', error: '',
      step: row ? 'qty' : 'bin',
      qty: action === 'adjusted' && row ? Number(row.qty) : 1,
    };
    redraw();
    document.getElementById('flow').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  on('.js-cancel', () => { flow = null; redraw(); });
  on('.js-rate-wine', () => {
    flow = { action: 'rated', step: 'stars', error: '' };
    redraw();
    document.getElementById('flow').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  on('[data-rate-wine]', async e => {
    const rating = Number(e.currentTarget.dataset.rateWine);
    const restore = busyButton(e.currentTarget, 'Saving…');
    try {
      const reply = await store.send('rated', { wine_id: wine.wine_id, rating });
      app.last = { action: 'rated', wine_id: wine.wine_id, rating, log_id: reply.log_id };
      setState(reply.state);
      store.fetchDrinks();          // so "Your ratings" and Ratings show it straight away
      flow = null;
      go('#/done');
    } catch (err) {
      restore();
      flow.error = err.message;
      redraw();
    }
  });
  on('[data-bin-row]', e => {
    flow.row = rows.find(s => s.stock_id === e.currentTarget.dataset.binRow);
    flow.step = 'qty';
    if (flow.action === 'adjusted') flow.qty = Number(flow.row.qty);
    redraw();
  });
  const limits = () => (flow.action === 'adjusted' ? [0, 9999] : [1, Number(flow.row.qty)]);
  on('.js-minus', () => { flow.qty = Math.max(limits()[0], flow.qty - 1); redraw(); });
  on('.js-plus', () => { flow.qty = Math.min(limits()[1], flow.qty + 1); redraw(); });
  on('.js-next', () => { flow.step = 'to'; flow.error = ''; redraw(); });
  on('.js-other-bin', () => { flow.step = 'to'; flow.error = ''; redraw(); });

  on('[data-suggest]', e => {
    flow.toBin = e.currentTarget.dataset.suggest;
    flow.error = '';
    afterBinChosen(wine);
    redraw();
  });

  on('.js-check-bin', () => {
    const typed = document.getElementById('to-bin').value;
    flow.toBin = typed.trim().toUpperCase();
    const code = normaliseBinCode(typed, app.data.bins);
    if (!code) {
      const ex = binExample(app.data.bins);
      flow.error = !typed.trim()
        ? `Type the bin code first, for example ${ex}.`
        : newStyleCodes(app.data.bins) && !typed.includes('-')
          ? `Bin codes have a dash now: type it like ${ex}.`
          : `There's no bin called "${typed.trim()}". Bin codes look like ${ex}.`;
      redraw(); focusBinInput(); return;
    }
    flow.toBin = code;
    flow.error = '';
    afterBinChosen(wine);
    if (flow.step === 'confirm') { save(wine, document.querySelector('.js-check-bin')); return; }  // typed bins: the button was the confirmation
    redraw();
    if (flow.step === 'to') focusBinInput();
  });

  on('.js-pick-map', () => {
    const fromBin = flow.row.location === 'Cellar' ? flow.row.bin : '';
    const first = flow.action === 'arrived' ? suggestBins(wine, flow.qty, app.data)[0] : null;
    app.pick = {
      wineId: wine.wine_id, title: wineTitle(wine), qty: flow.qty, fromBin,
      needed: flow.qty * slotFor(wine, app.data.settings), flow, chosen: '',
    };
    app.mapView = '';
    if (first) app.mapBin = first.bin;            // open the map on the wall of the best suggestion
    go('#/map');
  });

  on('.js-save', e => save(wine, e.currentTarget));

  const binInput = document.getElementById('to-bin');
  if (binInput) {
    binInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') document.querySelector('.js-check-bin').click();
    });
  }
}

function focusBinInput() {
  const input = document.getElementById('to-bin');
  if (input) input.focus();
}

async function save(wine, button) {
  const restore = busyButton(button);
  const row = flow.row;
  const fields = { stock_id: row.stock_id };
  if (flow.action === 'adjusted') Object.assign(fields, { new_qty: flow.qty, pin: app.adminPin });
  else fields.qty = flow.qty;
  if (ACTIONS[flow.action].needsBin) fields.to_bin = flow.toBin;
  try {
    const reply = await store.send(flow.action, fields);
    app.last = {
      action: flow.action, wine_id: wine.wine_id, qty: flow.qty, log_id: reply.log_id,
      fromLocation: row.location, fromBin: row.bin || '', fromQty: Number(row.qty),
      toBin: flow.toBin, due: row.delivery_due || '',
    };
    setState(reply.state);
    flow = null;
    go('#/done');
  } catch (err) {
    restore();
    flow.error = err.message;
    draw(wine.wine_id);
  }
}
