// The bottle screen: what the wine is, where it is, and Drunk / Moved to… / Gave away.
// A change goes through small steps on this same screen:
//   which bin (only if it's in more than one) → how many → (for Moved) which bin to → save.

import { app, setState } from '../app.js';
import * as store from '../store.js';
import {
  wineTitle, wineByline, readinessCode, READINESS_WORDS, cellarRows, describeBin, sumQty, bottles,
  elsewhereLine, normaliseBinCode, freeSpace, slotFor,
} from '../rules.js';
import { esc, show, on, go, busyButton, messageBox } from '../ui.js';

const ACTION_WORDS = {
  drunk: { button: 'Drunk', verb: 'drunk' },
  gave_away: { button: 'Gave away', verb: 'given away' },
  moved: { button: 'Moved to…', verb: 'moved' },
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

/** Once the bin to move to is known: check it, then ask to confirm (or warn that it looks full). */
function afterBinChosen(wine) {
  if (flow.toBin === flow.row.bin) {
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

  const rows = cellarRows(wineId, data);
  const code = readinessCode(wine, data.settings);
  const windowText = wine.drink_from && wine.drink_to
    ? (wine.drink_from === wine.drink_to ? `Best drunk in ${wine.drink_from}` : `Best drunk ${wine.drink_from} to ${wine.drink_to}`)
    : '';
  const other = elsewhereLine(wineId, data);

  const about = `
    <section class="wine-head">
    <h1 class="wine-name">${esc(wine.name)}</h1>
    <p class="wine-sub">${esc([wine.vintage || 'Non-vintage', wineByline(wine) || wine.region].filter(Boolean).join(' · '))}</p>
    ${code ? `<p class="chip chip-${code}">${esc(READINESS_WORDS[code])}</p>` : ''}
    ${windowText ? `<p class="quiet">${esc(windowText)}</p>` : ''}
    </section>`;

  const where = rows.length
    ? `<h2>In the cellar: ${esc(bottles(sumQty(rows)))}</h2>
       <ul class="bin-list">${rows.map(s => `
         <li><strong>${esc(describeBin(s.bin, data.binsByCode))}</strong><br>${esc(bottles(Number(s.qty)))}</li>`).join('')}
       </ul>`
    : `<h2>None in the cellar</h2>`;

  show(`
    ${header()}
    ${about}
    ${where}
    ${other ? `<p class="quiet">${esc(other)}</p>` : ''}
    <div id="flow">${rows.length ? flowHtml(wine, rows) : ''}</div>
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

function flowHtml(wine, rows) {
  if (!flow) {
    return `
      <div class="actions">
        <button class="btn btn-primary btn-huge" data-start="drunk">Drunk</button>
        <button class="btn btn-secondary btn-huge" data-start="moved">Moved to…</button>
        <button class="btn btn-secondary btn-huge" data-start="gave_away">Gave away</button>
      </div>`;
  }

  const words = ACTION_WORDS[flow.action];
  const cancel = `<button class="btn btn-secondary js-cancel">Cancel</button>`;
  const error = messageBox(flow.error);

  if (flow.step === 'bin') {
    return `
      <section class="step">
        <h2>${esc(words.button)} – which bin is it from?</h2>
        ${rows.map(s => `
          <button class="btn btn-choice" data-bin-row="${esc(s.stock_id)}">
            ${esc(describeBin(s.bin, app.data.binsByCode))} <span class="quiet">(${esc(bottles(Number(s.qty)))})</span>
          </button>`).join('')}
        ${cancel}
      </section>`;
  }

  const row = flow.row;
  const max = Number(row.qty);
  const stepper = `
    <div class="stepper">
      <button class="btn btn-step js-minus" aria-label="One fewer" ${flow.qty <= 1 ? 'disabled' : ''}>–</button>
      <span class="stepper-value" aria-live="polite">${esc(bottles(flow.qty))}</span>
      <button class="btn btn-step js-plus" aria-label="One more" ${flow.qty >= max ? 'disabled' : ''}>+</button>
    </div>`;

  if (flow.step === 'qty' && flow.action !== 'moved') {
    return `
      <section class="step">
        <h2>How many bottles ${esc(words.verb)}?</h2>
        ${stepper}
        ${error}
        <button class="btn btn-go js-save">${esc(words.button)} – ${esc(bottles(flow.qty))} from ${esc(row.bin)}</button>
        ${cancel}
      </section>`;
  }

  if (flow.step === 'qty') {   // moved
    return `
      <section class="step">
        <h2>How many bottles are you moving from ${esc(row.bin)}?</h2>
        ${stepper}
        <button class="btn btn-go js-next">Next</button>
        ${cancel}
      </section>`;
  }

  if (flow.step === 'to') {
    return `
      <section class="step">
        <h2>Which bin ${flow.qty === 1 ? 'is it' : 'are they'} going to?</h2>
        <button class="btn btn-primary btn-huge js-pick-map">Choose on the map</button>
        <label class="field-label" for="to-bin">Or type the bin code, for example D4</label>
        <input id="to-bin" class="search bin-input" type="text" autocomplete="off" autocorrect="off"
               autocapitalize="characters" spellcheck="false" maxlength="4" enterkeyhint="done"
               value="${esc(flow.toBin)}">
        ${error}
        <button class="btn btn-go js-check-bin">Move ${esc(bottles(flow.qty))} to this bin</button>
        ${cancel}
      </section>`;
  }

  if (flow.step === 'confirm') {
    return `
      <section class="step">
        <h2>Move ${esc(bottles(flow.qty))} from ${esc(row.bin)} to ${esc(flow.toBin)}?</h2>
        <p>${esc(describeBin(flow.toBin, app.data.binsByCode))}</p>
        ${error}
        <button class="btn btn-go js-save">Yes, move ${flow.qty === 1 ? 'it' : 'them'} to ${esc(flow.toBin)}</button>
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

function bindFlow(wine, rows) {
  const redraw = () => draw(wine.wine_id);

  on('[data-start]', e => {
    const action = e.currentTarget.dataset.start;
    flow = { action, step: rows.length > 1 ? 'bin' : 'qty', row: rows.length > 1 ? null : rows[0], qty: 1, toBin: '', error: '' };
    redraw();
    document.getElementById('flow').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  on('.js-cancel', () => { flow = null; redraw(); });
  on('[data-bin-row]', e => {
    flow.row = rows.find(s => s.stock_id === e.currentTarget.dataset.binRow);
    flow.step = 'qty';
    redraw();
  });
  on('.js-minus', () => { flow.qty = Math.max(1, flow.qty - 1); redraw(); });
  on('.js-plus', () => { flow.qty = Math.min(Number(flow.row.qty), flow.qty + 1); redraw(); });
  on('.js-next', () => { flow.step = 'to'; flow.error = ''; redraw(); focusBinInput(); });
  on('.js-other-bin', () => { flow.step = 'to'; flow.error = ''; redraw(); focusBinInput(); });

  on('.js-check-bin', () => {
    const typed = document.getElementById('to-bin').value;
    flow.toBin = typed.trim().toUpperCase();
    const code = normaliseBinCode(typed, app.data.bins);
    if (!code) {
      flow.error = typed.trim()
        ? `There's no bin called "${typed.trim()}". Bins look like C4 or E10.`
        : 'Type the bin code first, for example D4.';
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
    app.pick = {
      wineId: wine.wine_id, title: wineTitle(wine), qty: flow.qty, fromBin: flow.row.bin,
      needed: flow.qty * slotFor(wine, app.data.settings), flow, chosen: '',
    };
    app.mapView = '';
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
  const fields = { stock_id: flow.row.stock_id, qty: flow.qty };
  if (flow.action === 'moved') fields.to_bin = flow.toBin;
  try {
    const reply = await store.send(flow.action, fields);
    app.last = {
      action: flow.action, wine_id: wine.wine_id, qty: flow.qty,
      fromBin: flow.row.bin, toBin: flow.toBin, log_id: reply.log_id,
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
