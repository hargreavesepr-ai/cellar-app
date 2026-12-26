// History: the Log, newest first, in sentences, e.g.
// "Dad drank 1 Château Beaumont 2011 from C4 – Tue 3 Dec, 18:05", with Undo on recent rows.

import { app, setState } from '../app.js';
import * as store from '../store.js';
import { wineTitle, stars } from '../rules.js';
import { esc, show, on, topBar, busyButton, messageBox } from '../ui.js';

const UNDO_MAX_ACTIONS = 10;      // the same limits as the API
const UNDO_MAX_HOURS = 24;
const UNDOABLE = ['drunk', 'gave_away', 'moved', 'arrived', 'sent_to_storage', 'added', 'adjusted', 'rated'];

let message = { text: '', kind: 'ok' };

export function historyScreen() {
  const log = app.data.log || [];        // newest first
  const undoable = canUndo(log);

  const rows = log.map(r => `
    <li class="log-row ${isTrue(r.undone) ? 'is-undone' : ''}">
      <p class="log-text">${esc(sentence(r))}</p>
      <p class="quiet log-when">${esc(when(r.timestamp))}${isTrue(r.undone) ? ' · undone' : ''}</p>
      ${r.rating && r.action !== 'rated' ? `<p class="quiet">Rated ${esc(r.rating)} out of 5${r.note ? ` – “${esc(r.note)}”` : ''}</p>` : ''}
      ${undoable.has(r.log_id) ? `<button class="btn btn-secondary btn-small" data-undo="${esc(r.log_id)}">Undo this</button>` : ''}
    </li>`).join('');

  show(`
    ${topBar('History', '#/menu')}
    ${messageBox(message.text, message.kind)}
    ${log.length
      ? `<ul class="log-list">${rows}</ul>
         <p class="quiet">Showing the latest ${log.length}. The full history is in the Sheet's Log tab.</p>`
      : '<p class="quiet">Nothing has been recorded yet.</p>'}
  `);
  message = { text: '', kind: 'ok' };

  on('[data-undo]', async e => {
    const restore = busyButton(e.currentTarget, 'Undoing…');
    try {
      const reply = await store.send('undo', { log_id: e.currentTarget.dataset.undo });
      setState(reply.state);
      message = { text: 'Undone.', kind: 'ok' };
    } catch (err) {
      restore();
      message = { text: err.message, kind: 'error' };
    }
    historyScreen();
  });
}

/** Which rows can still be undone: among the last 10 changes, from the last 24 hours, not undone. */
function canUndo(log) {
  const recent = log.filter(r => r.action !== 'undo' && r.action !== 'sheet_edit').slice(0, UNDO_MAX_ACTIONS);
  const cutoff = Date.now() - UNDO_MAX_HOURS * 36e5;
  return new Set(recent
    .filter(r => UNDOABLE.includes(r.action) && !isTrue(r.undone) && new Date(r.timestamp).getTime() >= cutoff)
    .map(r => r.log_id));
}

function isTrue(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}

function when(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) +
    ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** One log row as a sentence. */
function sentence(r) {
  const wine = app.data.winesById[r.wine_id];
  const title = wine ? wineTitle(wine) : (r.wine_id || 'a wine');
  const who = r.user || 'Someone';
  const n = Math.abs(Number(r.qty)) || '';
  const place = (loc, bin) => (loc === 'Cellar' ? bin : loc === 'Reserves' ? 'reserves' : loc === 'En Barrique' ? 'en barrique' : (loc || '').toLowerCase());

  switch (r.action) {
    case 'drunk':           return `${who} drank ${n} ${title} from ${r.from_bin}`;
    case 'rated':           return `${who} rated ${title} ${stars(r.rating)}`;
    case 'gave_away':       return `${who} gave away ${n} ${title} from ${r.from_bin}`;
    case 'moved':           return `${who} moved ${n} ${title} from ${r.from_bin} to ${r.to_bin}`;
    case 'arrived':         return `${n} ${title} arrived from ${place(r.from_location)} – ${who} put ${n === 1 ? 'it' : 'them'} in ${r.to_bin}`;
    case 'sent_to_storage': return `${who} recorded ${n} ${title} as sent from en barrique to reserves`;
    case 'added':           return `${who} added ${n} ${title} to ${place(r.to_location, r.to_bin)}${/new wine/i.test(r.note) ? ' (new wine)' : ''}`;
    case 'adjusted':        return `${who} corrected the count of ${title} in ${place(r.to_location, r.to_bin)}: ${(String(r.note || '').match(/from \d+ to \d+/) || [''])[0]}`;
    case 'undo':            return `${who} undid a change to ${title}`;
    case 'sheet_edit':      return `${who} edited the Sheet: ${r.note || ''}`;
    default:                return `${who}: ${r.action} ${n} ${title}`;
  }
}
