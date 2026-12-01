// After every change: a plain sentence saying what happened, a big Undo button,
// and (for a bottle that was drunk) an optional, skippable 1–5 rating.

import { app, setState } from '../app.js';
import * as store from '../store.js';
import { wineTitle, bottles } from '../rules.js';
import { esc, show, on, go, busyButton, messageBox } from '../ui.js';

const RATING_WORDS = { 1: 'Poor', 2: 'All right', 3: 'Good', 4: 'Very good', 5: 'Superb' };

export function doneScreen() {
  const last = app.last;
  if (!last) { go('#/'); return; }
  const wine = app.data.winesById[last.wine_id];
  const title = wine ? wineTitle(wine) : last.wine_id;

  const showRating = last.action === 'drunk' && !last.undone && !last.rated && !last.skippedRating;

  show(`
    ${messageBox((last.undone ? '' : '✓ ') + sentence(last, title), last.undone ? 'warn' : 'ok')}
    ${messageBox(last.error)}

    ${last.undone ? '' : `<button class="btn btn-undo js-undo">Undo</button>`}

    ${showRating ? `
      <section class="step">
        <h2>How was it? <span class="quiet">(you can skip this)</span></h2>
        <div class="ratings">
          ${[1, 2, 3, 4, 5].map(n => `
            <button class="btn btn-rating ${last.rating === n ? 'is-on' : ''}" data-rating="${n}" aria-pressed="${last.rating === n}">
              ${n} – ${RATING_WORDS[n]}
            </button>`).join('')}
        </div>
        <label class="field-label" for="rating-note">A note (optional)</label>
        <textarea id="rating-note" class="note" rows="3">${esc(last.note || '')}</textarea>
        <button class="btn btn-go js-rate" ${last.rating ? '' : 'disabled'}>Save rating</button>
        <button class="btn btn-secondary js-skip">Skip</button>
      </section>` : ''}
    ${last.rated ? `<p class="quiet">Rating saved: ${last.rating} – ${RATING_WORDS[last.rating]}.</p>` : ''}

    <div class="actions">
      <a class="btn btn-primary" href="#/">Back to home</a>
      ${wine ? `<a class="btn btn-secondary" href="#/wine/${esc(wine.wine_id)}">Back to this wine</a>` : ''}
    </div>
  `);

  on('.js-undo', async e => {
    const restore = busyButton(e.currentTarget, 'Undoing…');
    try {
      const reply = await store.send('undo', { log_id: last.log_id });
      setState(reply.state);
      last.undone = true;
      last.error = '';
    } catch (err) {
      restore();
      last.error = err.message;
    }
    doneScreen();
  });

  on('[data-rating]', e => {
    last.note = document.getElementById('rating-note').value;
    last.rating = Number(e.currentTarget.dataset.rating);
    doneScreen();
  });

  on('.js-rate', async e => {
    last.note = document.getElementById('rating-note').value;
    const restore = busyButton(e.currentTarget);
    try {
      const reply = await store.send('rate', { log_id: last.log_id, rating: last.rating, note: last.note });
      setState(reply.state);
      last.rated = true;
      last.error = '';
    } catch (err) {
      restore();
      last.error = err.message;
    }
    doneScreen();
  });

  on('.js-skip', () => { last.skippedRating = true; doneScreen(); });
}

/** How many of this wine are now in a bin. */
function leftIn(bin, wineId) {
  return app.data.stock
    .filter(s => s.wine_id === wineId && s.location === 'Cellar' && s.bin === bin)
    .reduce((t, s) => t + Number(s.qty), 0);
}

function sentence(last, title) {
  const n = bottles(last.qty);
  const left = leftIn(last.fromBin, last.wine_id);

  if (last.undone) {
    if (last.action === 'moved') {
      return `Undone – ${n} of ${title} moved back from ${last.toBin} to ${last.fromBin}.`;
    }
    return `Undone – ${n} of ${title} put back in bin ${last.fromBin}. ${left} in bin ${last.fromBin} now.`;
  }

  if (last.action === 'moved') {
    const there = leftIn(last.toBin, last.wine_id);
    return `Done – ${n} of ${title} moved from ${last.fromBin} to ${last.toBin}. ` +
      `${last.toBin} now has ${there} of this wine; ${left} left in ${last.fromBin}.`;
  }

  const verb = last.action === 'drunk' ? 'drunk' : 'given away';
  const rest = left === 0 ? `That was the last one in bin ${last.fromBin}.` : `${left} left in bin ${last.fromBin}.`;
  return `Done – ${n} of ${title} ${verb}. ${rest}`;
}
