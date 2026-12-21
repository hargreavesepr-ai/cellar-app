// After every change: a plain sentence saying what happened, a big Undo button,
// and (for a bottle that was drunk) an optional star rating: one tap saves it.

import { app, setState } from '../app.js';
import * as store from '../store.js';
import { wineTitle, bottles, stars, RATING_WORDS } from '../rules.js';
import { esc, show, on, go, busyButton, messageBox } from '../ui.js';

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
        <h2>How was it? <span class="quiet">(tap the stars, or skip)</span></h2>
        <div class="ratings">
          ${[5, 4, 3, 2, 1].map(n => `
            <button class="btn btn-rating" data-rating="${n}" aria-label="${n} stars, ${RATING_WORDS[n]}">
              <span class="rating-stars" aria-hidden="true">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>
              <span>${RATING_WORDS[n]}</span>
            </button>`).join('')}
        </div>
        <button class="btn btn-secondary js-skip">Skip</button>
      </section>` : ''}
    ${last.rated ? `<p class="rated">Rated ${esc(stars(last.rating))}</p>` : ''}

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

  // One tap on the stars saves the rating.
  on('[data-rating]', async e => {
    const rating = Number(e.currentTarget.dataset.rating);
    const restore = busyButton(e.currentTarget, 'Saving…');
    try {
      const reply = await store.send('rate', { log_id: last.log_id, rating });
      last.rating = rating;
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

/** How many of this wine are now at a place: a cellar bin, or "Reserves" / "En Barrique". */
function countAt(wineId, location, bin = '') {
  return app.data.stock
    .filter(s => s.wine_id === wineId && s.location === location && (location !== 'Cellar' || s.bin === bin))
    .reduce((t, s) => t + Number(s.qty), 0);
}

/** "in bin C4", "in reserves", "en barrique" */
function placeName(location, bin) {
  if (location === 'Cellar') return `in bin ${bin}`;
  if (location === 'Reserves') return 'in reserves';
  return 'en barrique';
}

function sentence(last, title) {
  const n = bottles(last.qty);
  const inBin = bin => countAt(last.wine_id, 'Cellar', bin);

  if (last.undone) {
    switch (last.action) {
      case 'moved':
        return `Undone – ${n} of ${title} moved back from ${last.toBin} to ${last.fromBin}.`;
      case 'arrived':
        return `Undone – ${n} of ${title} taken back out of ${last.toBin} and put back ${placeName(last.fromLocation)}.`;
      case 'sent_to_storage':
        return `Undone – ${n} of ${title} back to en barrique.`;
      case 'added':
        return `Undone – the ${n} of ${title} just added have been taken off again.`;
      case 'rated':
        return `Undone – the rating for ${title} has been removed.`;
      case 'adjusted':
        return `Undone – the count of ${title} ${placeName(last.fromLocation, last.fromBin)} is back to ${last.fromQty}.`;
      default:
        return `Undone – ${n} of ${title} put back in bin ${last.fromBin}. ${inBin(last.fromBin)} in bin ${last.fromBin} now.`;
    }
  }

  switch (last.action) {
    case 'moved':
      return `Done – ${n} of ${title} moved from ${last.fromBin} to ${last.toBin}. ` +
        `${last.toBin} now has ${inBin(last.toBin)} of this wine; ${inBin(last.fromBin)} left in ${last.fromBin}.`;
    case 'arrived': {
      const left = countAt(last.wine_id, last.fromLocation);
      return `Done – ${n} of ${title} arrived in the cellar, now in bin ${last.toBin}. ` +
        `${left} left ${placeName(last.fromLocation)}.`;
    }
    case 'sent_to_storage':
      return `Done – ${n} of ${title} moved from en barrique to reserves. ` +
        `${countAt(last.wine_id, 'Reserves')} in reserves now.`;
    case 'added':
      return `Done – ${n} of ${title} added ${placeName(last.toLocation, last.toBin)}.`;
    case 'rated':
      return `Done – ${title} rated ${stars(last.rating)}. No bottles were taken out.`;
    case 'adjusted':
      return `Done – the count of ${title} ${placeName(last.fromLocation, last.fromBin)} is now ${last.qty} (it was ${last.fromQty}).`;
    default: {
      const verb = last.action === 'drunk' ? 'drunk' : 'given away';
      const left = inBin(last.fromBin);
      const rest = left === 0 ? `That was the last one in bin ${last.fromBin}.` : `${left} left in bin ${last.fromBin}.`;
      return `Done – ${n} of ${title} ${verb}. ${rest}`;
    }
  }
}
