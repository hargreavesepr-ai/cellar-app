// The rules the app applies, as described in CLAUDE.md under "Rules the app applies".
// Nothing in this file talks to the internet or draws on the screen.

// ---------- Small helpers ----------

export function thisYear() {
  return new Date().getFullYear();
}

function num(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** "Château Labégorce 2005", or "Tawny Port" for a non-vintage wine. */
export function wineTitle(wine) {
  return wine.vintage ? `${wine.name} ${wine.vintage}` : wine.name;
}

/**
 * The producer and appellation, when the name doesn't already say them:
 * "Vintage Port (half) 2011" → "Dow's · Port". Tells apart wines with the same name.
 */
export function wineByline(wine) {
  const name = plain(wine.name);
  return [wine.producer, wine.appellation]
    .filter(part => part && !name.includes(plain(part)))
    .join(' · ');
}

export function bottles(n) {
  return n === 1 ? '1 bottle' : `${Number(n).toLocaleString('en-GB')} bottles`;   // "1,715 bottles"
}

// ---------- Readiness (the B/C/T code) ----------

/** Returns 'B', 'C', 'T' or '' for a wine. */
export function readinessCode(wine, settings) {
  const hj = String(wine.hj_code || '').trim().toUpperCase();
  if (hj === 'B' || hj === 'C' || hj === 'T') return hj;

  const from = num(wine.drink_from);
  const to = num(wine.drink_to);
  if (from === null || to === null) return '';
  const year = thisYear();
  const fraction = num(settings.a_point_fraction) ?? 0.5;
  if (from > year) return 'T';
  if (year >= from + (to - from) * fraction) return 'C';
  return 'B';
}

export const READINESS_WORDS = {
  T: 'Not ready yet',
  B: 'Drinking well',
  C: 'At its best',
  '': '',
};

// ---------- Bins ----------

/** "chest height", "eye level", "top shelf", "floor level" – from the Bins tab, without the metres. */
export function heightWords(bin) {
  const words = String(bin.height || '').replace(/\(.*\)/, '').trim().toLowerCase();
  if (!words) return '';
  if (words.includes(' ')) return words;                  // "eye level", "top shelf"
  if (words === 'floor') return 'floor level';
  return `${words} height`;                               // "chest height", "knee height"
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function wallWords(bin, full = true) {
  switch (bin.wall) {
    case 'Left':  return full ? `left wall, ${ordinal(Number(bin.col))} bin from the door` : 'left wall';
    case 'End':   return full ? 'end wall, facing you' : 'end wall';
    case 'Right': return full ? 'right wall, under the worktop' : 'right wall';
    default:      return '';
  }
}

/** "C4 – chest height, left wall, 4th bin from the door" */
export function describeBin(code, binsByCode, full = true) {
  const bin = binsByCode[code];
  if (!bin) return code;
  const parts = [heightWords(bin), wallWords(bin, full)].filter(Boolean);
  return parts.length ? `${code} – ${parts.join(', ')}` : code;
}

/**
 * Turns what someone typed into a real bin code: " c4 " → "C4".
 * B7 is a display panel covering B7–C8, so C7, B8 and C8 all mean B7; D8 means D7.
 * Returns '' if there is no such bin.
 */
export function normaliseBinCode(typed, bins) {
  const code = String(typed || '').replace(/\s+/g, '').toUpperCase();
  if (!code) return '';
  if (bins.some(b => b.bin === code)) return code;
  const m = code.match(/^([A-F])(\d{1,2})$/);
  if (!m) return '';
  for (const b of bins) {
    const span = String(b.spans || '').match(/^([A-F])(\d+)\s*[–-]\s*([A-F])(\d+)$/);
    if (!span) continue;
    const [, r1, c1, r2, c2] = span;
    if (m[1] >= r1 && m[1] <= r2 && Number(m[2]) >= Number(c1) && Number(m[2]) <= Number(c2)) return b.bin;
  }
  return '';
}

/** Bin space used, in standard bottles: Σ qty × slot_<shape>. */
export function usedSpace(binCode, data) {
  let used = 0;
  for (const s of data.stock) {
    if (s.location !== 'Cellar' || s.bin !== binCode) continue;
    const wine = data.winesById[s.wine_id];
    const slot = num(data.settings['slot_' + (wine && wine.shape)]) ?? 1;
    used += Number(s.qty) * slot;
  }
  return used;
}

/** Free space as whole bottles (never below 0, because some bins are over-full). */
export function freeSpace(binCode, data) {
  const bin = data.binsByCode[binCode];
  if (!bin) return 0;
  return Math.max(0, Math.floor(Number(bin.capacity_75cl) - usedSpace(binCode, data) + 1e-9));
}

export function slotFor(wine, settings) {
  return num(settings['slot_' + wine.shape]) ?? 1;
}

// ---------- Preparing the data ----------

/** Adds look-up tables to the state from the server, so screens can find things quickly. */
export function prepare(state) {
  const data = Object.assign({}, state);
  data.winesById = {};
  for (const w of state.wines) data.winesById[w.wine_id] = w;
  data.binsByCode = {};
  for (const b of state.bins) data.binsByCode[b.bin] = b;
  data.stockByWine = {};
  for (const s of state.stock) {
    if (!(Number(s.qty) > 0)) continue;
    (data.stockByWine[s.wine_id] ||= []).push(s);
  }
  return data;
}

export function cellarRows(wineId, data) {
  return (data.stockByWine[wineId] || [])
    .filter(s => s.location === 'Cellar')
    .sort((a, b) => String(a.bin).localeCompare(String(b.bin), 'en', { numeric: true }));
}

export function sumQty(rows) {
  return rows.reduce((t, s) => t + Number(s.qty), 0);
}

// ---------- "Worth drinking soon" ----------

export const FILTERS = {
  All:            () => true,
  Red:            w => w.colour === 'Red',
  White:          w => w.colour === 'White',
  Other:          w => w.colour === 'Sweet' || w.colour === 'Fortified',   // sweet wines and port
};

/** Returns [{wine, reason, readiness}] for the home page. */
export function suggestions(data, filterName = 'All') {
  const year = thisYear();
  const filter = FILTERS[filterName] || FILTERS.All;
  const candidates = [];

  for (const wineId of Object.keys(data.stockByWine)) {
    if (cellarRows(wineId, data).length === 0) continue;
    const wine = data.winesById[wineId];
    if (!wine || !filter(wine)) continue;
    const code = readinessCode(wine, data.settings);
    if (code === 'T' || code === '') continue;          // never suggest a wine that isn't ready

    const to = num(wine.drink_to);
    let rank, reason;
    if (to !== null && to < year)          { rank = 1; reason = 'Past its best window – open soon'; }
    else if (to === year)                  { rank = 2; reason = 'Last year of its window'; }
    else if (to === year + 1)              { rank = 3; reason = 'Drink by next year'; }
    else if (code === 'C')                 { rank = 4; reason = 'At its best'; }
    else                                   { rank = 5; reason = 'Drinking well'; }
    candidates.push({ wine, reason, rank, readiness: code, to: to ?? 9999 });
  }

  candidates.sort((a, b) =>
    a.rank - b.rank || a.to - b.to || wineTitle(a.wine).localeCompare(wineTitle(b.wine)));

  const count = num(data.settings.suggestions_count) ?? 8;
  const perGroup = {};
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= count) break;
    const g = c.wine.group;
    if (filterName === 'All' && (perGroup[g] || 0) >= 3) continue;   // no more than 3 from one group
    perGroup[g] = (perGroup[g] || 0) + 1;
    picked.push(c);
  }
  return picked;
}

// ---------- Find a bottle ----------

/** Lower case with the accents taken off: "Labégorce" → "labegorce". */
export function plain(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Every word typed must appear somewhere in the name, producer, vintage, appellation or region.
 * Only wines with stock (not "Check") are returned, cellar ones first.
 */
export function search(query, data, limit = 60) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const results = [];
  for (const wine of data.wines) {
    const rows = (data.stockByWine[wine.wine_id] || []).filter(s => s.location !== 'Check');
    if (rows.length === 0) continue;
    const haystack = plain([wine.name, wine.producer, wine.vintage, wine.appellation, wine.region].join(' '));
    if (!words.every(w => haystack.includes(w))) continue;
    const inCellar = sumQty(rows.filter(s => s.location === 'Cellar'));
    results.push({ wine, inCellar });
  }
  results.sort((a, b) =>
    (b.inCellar > 0) - (a.inCellar > 0) ||
    String(a.wine.name).localeCompare(String(b.wine.name)) ||
    Number(a.wine.vintage || 0) - Number(b.wine.vintage || 0));
  return results.slice(0, limit);
}

/** "In reserves: 12 · En barrique: 6 (due Summer 2026)" – the quieter line for wine kept elsewhere. */
export function elsewhereLine(wineId, data) {
  const rows = data.stockByWine[wineId] || [];
  const reserves = sumQty(rows.filter(s => s.location === 'Reserves'));
  const barrique = rows.filter(s => s.location === 'En Barrique');
  const parts = [];
  if (reserves) parts.push(`In reserves: ${reserves}`);
  if (barrique.length) {
    const due = [...new Set(barrique.map(s => s.delivery_due).filter(Boolean))].join(', ');
    parts.push(`En barrique: ${sumQty(barrique)}${due ? ` (due ${due})` : ''}`);
  }
  return parts.join(' · ');
}

// ---------- The cellar map (Phase 2) ----------

/**
 * Which colour a wine counts as on the map:
 *   'soon'     green – at its best, or its window ends by next year
 *   'well'     amber – drinking well
 *   'notready' blue  – not ready yet
 *   ''         no dates, so no colour
 */
export function drinkCategory(wine, settings) {
  const code = readinessCode(wine, settings);
  if (code === 'T') return 'notready';
  if (code === 'C') return 'soon';
  if (code === 'B') {
    const to = num(wine.drink_to);
    return to !== null && to <= thisYear() + 1 ? 'soon' : 'well';
  }
  return '';
}

export const CATEGORY_WORDS = {
  soon: 'Drink soon',
  well: 'Drinking well',
  notready: 'Not ready yet',
  empty: 'Empty',
};

/** The cellar stock in one bin, biggest first: [{row, wine}] */
export function binContents(binCode, data) {
  return data.stock
    .filter(s => s.location === 'Cellar' && s.bin === binCode && Number(s.qty) > 0)
    .map(s => ({ row: s, wine: data.winesById[s.wine_id] }))
    .filter(x => x.wine)
    .sort((a, b) => Number(b.row.qty) - Number(a.row.qty) || wineTitle(a.wine).localeCompare(wineTitle(b.wine)));
}

/** The colour that covers most of a bin's bottles: 'soon', 'well', 'notready', 'empty' or '' (unknown). */
export function binCategory(binCode, data) {
  const contents = binContents(binCode, data);
  if (contents.length === 0) return 'empty';
  const totals = {};
  for (const { row, wine } of contents) {
    const cat = drinkCategory(wine, data.settings);
    if (cat) totals[cat] = (totals[cat] || 0) + Number(row.qty);
  }
  let best = '';
  for (const cat of ['soon', 'well', 'notready']) {       // on a tie, the more urgent colour wins
    if ((totals[cat] || 0) > (totals[best] || 0)) best = cat;
  }
  return best;
}

/** Grid position of a bin on its wall: rows A–F are 1–6; "spans" such as B7–C8 make it bigger. */
export function binGridPlace(bin) {
  const rowNum = r => 'ABCDEF'.indexOf(r) + 1;
  const place = { row: rowNum(bin.row), col: Number(bin.col), rowEnd: rowNum(bin.row), colEnd: Number(bin.col) };
  const span = String(bin.spans || '').match(/^([A-F])(\d+)\s*[–-]\s*([A-F])(\d+)$/);
  if (span) {
    place.rowEnd = rowNum(span[3]);
    place.colEnd = Number(span[4]);
  }
  return place;
}

// ---------- Suggesting a bin for bottles arriving in the cellar (Phase 4) ----------

/**
 * Up to 3 bins for qty bottles of a wine: bins whose default_group matches the wine's group
 * and that have room. A bin already holding the same wine comes first; then rows by readiness
 * (ready to drink: C, D, then B, E; not ready: F, A, then E, B).
 * Returns [{ bin, free, sameWine }].
 */
export function suggestBins(wine, qty, data, exclude = '') {
  const needed = qty * slotFor(wine, data.settings);
  const rows = readinessCode(wine, data.settings) === 'T' ? 'FAEBCD' : 'CDBEAF';
  const groups = b => String(b.default_group || '').split('/').map(s => s.trim());
  const holds = b => cellarRows(wine.wine_id, data).some(s => s.bin === b.bin);
  return data.bins
    .filter(b => b.bin !== exclude && groups(b).includes(wine.group) && freeSpace(b.bin, data) >= needed)
    .sort((a, b) =>
      holds(b) - holds(a) ||
      rows.indexOf(a.row) - rows.indexOf(b.row) ||
      freeSpace(b.bin, data) - freeSpace(a.bin, data))
    .slice(0, 3)
    .map(b => ({ bin: b.bin, free: freeSpace(b.bin, data), sameWine: holds(b) }));
}

/** Plain words for where a stock row is: "C4 – chest height, …", "In reserves", "En barrique (due Summer 2026)". */
export function placeWords(row, data) {
  switch (row.location) {
    case 'Cellar': return describeBin(row.bin, data.binsByCode);
    case 'Reserves': return 'In reserves';
    case 'En Barrique': return `En barrique${row.delivery_due ? ` (due ${row.delivery_due})` : ''}`;
    case 'Check': return 'To be checked by Eric';
    default: return row.location;
  }
}

// ---------- Star ratings (Phase 5) ----------

export const RATING_WORDS = { 1: 'Poor', 2: 'All right', 3: 'Good', 4: 'Very good', 5: 'Superb' };

/** "★★★★☆ Very good" – always stars and words together. */
export function stars(n) {
  const r = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
  return `${'★'.repeat(r)}${'☆'.repeat(5 - r)} ${RATING_WORDS[r] || ''}`.trim();
}
