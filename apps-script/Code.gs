/**
 * Cellar app – the API (Google Apps Script, bound to the Cellar Google Sheet).
 *
 *   GET  ?action=state&key=...        → wines, stock, bins, settings, last 50 log rows
 *   POST {key, user, action, ...}      → one change per call, replies with the new state
 *
 * POST actions (Phase 1):
 *   drunk      {stock_id, qty}           take bottles out of a stock row
 *   gave_away  {stock_id, qty}           the same, logged as gave_away
 *   moved      {stock_id, qty, to_bin}   move bottles to another cellar bin
 *   undo       {log_id}                  reverse one of the recent changes
 *   rate       {log_id, rating, note}    add the optional 1–5 rating to a "drunk" row
 *
 * The secret key lives in Project Settings → Script Properties as APP_KEY.
 * It is never written in this file.
 *
 * Apps Script can't send HTTP error codes, so every reply is JSON with
 * "ok": true, or "ok": false plus an "error" sentence that the app shows as it is.
 */

const UNDO_MAX_ACTIONS = 10;          // Undo is allowed for the last 10 actions…
const UNDO_MAX_HOURS = 24;            // …or the last 24 hours, whichever is fewer.

// ---------- Entry points ----------

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    checkKey_(params.key);
    if (params.action === 'state') {
      return json_({ ok: true, state: readState_() });
    }
    throw new Error('Unknown action: ' + params.action);
  } catch (err) {
    return json_({ ok: false, error: err.message });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkKey_(body.key);
    checkUser_(body.user);

    const lock = LockService.getScriptLock();
    lock.waitLock(20000); // wait up to 20 s for another phone to finish
    let result;
    try {
      switch (body.action) {
        case 'drunk':
        case 'gave_away': result = takeOut_(body); break;
        case 'moved':     result = move_(body); break;
        case 'undo':      result = undo_(body); break;
        case 'rate':      result = rate_(body); break;
        default: throw new Error('Unknown action: ' + body.action);
      }
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    return json_(Object.assign({ ok: true }, result, { state: readState_() }));
  } catch (err) {
    return json_({ ok: false, error: err.message });
  }
}

// ---------- Actions ----------

/** Drunk or Gave away: take qty bottles out of one stock row. */
function takeOut_(body) {
  const qty = checkQty_(body.qty);
  const row = findStockById_(body.stock_id);
  if (row.location !== 'Cellar') throw new Error('That bottle is not in the cellar.');
  changeStockQty_(row, -qty, body.user);
  const logId = appendLog_({
    user: body.user, action: body.action, wine_id: row.wine_id, qty: qty,
    from_location: row.location, from_bin: row.bin,
  });
  return { log_id: logId };
}

/** Moved to bin…: take qty from one row and add it to the same wine's row in the new bin. */
function move_(body) {
  const qty = checkQty_(body.qty);
  const toBin = String(body.to_bin || '').trim().toUpperCase();
  const from = findStockById_(body.stock_id);
  if (from.location !== 'Cellar') throw new Error('That bottle is not in the cellar.');
  if (!binExists_(toBin)) throw new Error('There is no bin called "' + toBin + '".');
  if (toBin === String(from.bin).toUpperCase()) throw new Error('It is already in bin ' + toBin + '.');
  if (qty > Number(from.qty)) throw new Error('Only ' + from.qty + ' left in bin ' + from.bin + '.');

  // Add first, then take away: taking away may delete the old row.
  addStock_(from.wine_id, 'Cellar', toBin, qty, body.user);
  changeStockQty_(findStockById_(from.stock_id), -qty, body.user);
  const logId = appendLog_({
    user: body.user, action: 'moved', wine_id: from.wine_id, qty: qty,
    from_location: 'Cellar', from_bin: from.bin, to_location: 'Cellar', to_bin: toBin,
  });
  return { log_id: logId };
}

/** Undo: reverse one recent log row, mark it undone and log the undo. */
function undo_(body) {
  const log = table_('Log');
  const target = log.rows.find(r => r.log_id === body.log_id);
  if (!target) throw new Error('Could not find that change in the log.');
  if (isTrue_(target.undone)) throw new Error('That change has already been undone.');

  const recent = log.rows
    .filter(r => r.action !== 'undo' && r.action !== 'sheet_edit')
    .slice(-UNDO_MAX_ACTIONS);
  const ageHours = (Date.now() - new Date(target.timestamp).getTime()) / 36e5;
  if (recent.indexOf(target) === -1 || !(ageHours <= UNDO_MAX_HOURS)) {
    throw new Error('That change is too old to undo here. Eric can fix it in the Sheet.');
  }

  const qty = Number(target.qty);
  switch (target.action) {
    case 'drunk':
    case 'gave_away':
      addStock_(target.wine_id, target.from_location, target.from_bin, qty, body.user);
      break;
    case 'moved': {
      const there = findStock_(target.wine_id, target.to_location, target.to_bin);
      if (!there || Number(there.qty) < qty) {
        throw new Error('Bin ' + target.to_bin + ' no longer has those bottles, so this can\'t be undone here.');
      }
      addStock_(target.wine_id, target.from_location, target.from_bin, qty, body.user);
      changeStockQty_(findStock_(target.wine_id, target.to_location, target.to_bin), -qty, body.user);
      break;
    }
    default:
      throw new Error('A "' + target.action + '" change can\'t be undone in the app yet.');
  }

  setCell_(log, target, 'undone', true);
  const logId = appendLog_({
    user: body.user, action: 'undo', wine_id: target.wine_id, qty: qty,
    from_location: target.to_location, from_bin: target.to_bin,
    to_location: target.from_location, to_bin: target.from_bin,
    note: 'Undid ' + target.log_id,
  });
  return { log_id: logId, undid: target.log_id };
}

/** Rate: store the optional rating and note on a "drunk" log row. */
function rate_(body) {
  const log = table_('Log');
  const target = log.rows.find(r => r.log_id === body.log_id);
  if (!target) throw new Error('Could not find that change in the log.');
  if (target.action !== 'drunk') throw new Error('Only a bottle that was drunk can be rated.');
  const rating = body.rating === '' || body.rating == null ? '' : Number(body.rating);
  if (rating !== '' && !(rating >= 1 && rating <= 5 && rating === Math.round(rating))) {
    throw new Error('The rating must be 1 to 5.');
  }
  setCell_(log, target, 'rating', rating);
  setCell_(log, target, 'note', String(body.note || '').slice(0, 500));
  return { log_id: target.log_id };
}

// ---------- Stock helpers ----------

function findStockById_(stockId) {
  const row = table_('Stock').rows.find(r => r.stock_id === stockId);
  if (!row) throw new Error('That bottle is no longer listed. Press Refresh and try again.');
  return row;
}

function findStock_(wineId, location, bin) {
  return table_('Stock').rows.find(r =>
    r.wine_id === wineId && r.location === location &&
    String(r.bin || '').toUpperCase() === String(bin || '').toUpperCase()) || null;
}

/** Changes a row's qty by delta. A row that reaches 0 is deleted (the Log keeps the history). */
function changeStockQty_(row, delta, user) {
  const stock = table_('Stock');
  const fresh = stock.rows.find(r => r.stock_id === row.stock_id);
  if (!fresh) throw new Error('That bottle is no longer listed. Press Refresh and try again.');
  const newQty = Number(fresh.qty) + delta;
  if (newQty < 0) {
    throw new Error('Only ' + fresh.qty + ' left' + (fresh.bin ? ' in bin ' + fresh.bin : '') + '.');
  }
  if (newQty === 0) {
    stock.sheet.deleteRow(fresh._row);
  } else {
    setCell_(stock, fresh, 'qty', newQty);
    setCell_(stock, fresh, 'updated', new Date());
    setCell_(stock, fresh, 'updated_by', user);
  }
}

/** Adds qty to the wine's row at that location and bin, or creates the row. */
function addStock_(wineId, location, bin, qty, user) {
  const existing = findStock_(wineId, location, bin);
  if (existing) {
    changeStockQty_(existing, qty, user);
    return;
  }
  const stock = table_('Stock');
  appendRow_(stock, {
    stock_id: nextId_(stock.rows, 'stock_id', 'S', 4),
    wine_id: wineId, location: location, bin: bin || '', qty: qty,
    updated: new Date(), updated_by: user,
  });
}

function binExists_(bin) {
  return table_('Bins').rows.some(r => String(r.bin).toUpperCase() === bin);
}

// ---------- Log helper ----------

function appendLog_(fields) {
  const log = table_('Log');
  const logId = nextId_(log.rows, 'log_id', 'L', 5);
  appendRow_(log, Object.assign({ log_id: logId, timestamp: new Date(), undone: false }, fields));
  return logId;
}

// ---------- Reading ----------

function readState_() {
  const strip = rows => rows.map(r => { const o = Object.assign({}, r); delete o._row; return o; });
  return {
    wines: strip(table_('Wines').rows),
    stock: strip(table_('Stock').rows),
    bins: strip(table_('Bins').rows),
    settings: readSettings_(),
    log: strip(table_('Log').rows.slice(-50).reverse()), // newest first
    serverTime: new Date().toISOString(),
  };
}

/**
 * Reads a tab into objects keyed by the header row, so column order never matters.
 * Each object also has _row, its row number in the sheet (used for writing back).
 */
function table_(name) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sheet) throw new Error('Missing tab: ' + name);
  const values = sheet.getDataRange().getValues();
  const headers = values.shift().map(String);
  const rows = [];
  values.forEach((row, i) => {
    if (!row.some(cell => cell !== '')) return;
    const obj = { _row: i + 2 };
    headers.forEach((h, c) => { if (h) obj[h] = row[c]; });
    rows.push(obj);
  });
  return { sheet: sheet, headers: headers, rows: rows };
}

function readSettings_() {
  const settings = {};
  table_('Settings').rows.forEach(r => { if (r.key) settings[r.key] = r.value; });
  return settings;
}

// ---------- Writing helpers ----------

function setCell_(table, row, header, value) {
  const c = table.headers.indexOf(header);
  if (c === -1) throw new Error('Missing column "' + header + '" in ' + table.sheet.getName());
  table.sheet.getRange(row._row, c + 1).setValue(value);
  row[header] = value;
}

function appendRow_(table, fields) {
  table.sheet.appendRow(table.headers.map(h => (h in fields ? fields[h] : '')));
}

/** Next id such as S0318 or L00001, one more than the highest in use. */
function nextId_(rows, header, prefix, digits) {
  let max = 0;
  rows.forEach(r => {
    const n = parseInt(String(r[header] || '').slice(prefix.length), 10);
    if (n > max) max = n;
  });
  return prefix + String(max + 1).padStart(digits, '0');
}

// ---------- Checks ----------

function checkKey_(key) {
  // trim() so a stray space or line break from copy-and-paste doesn't break it
  const expected = String(PropertiesService.getScriptProperties().getProperty('APP_KEY') || '').trim();
  if (!expected) throw new Error('APP_KEY is not set in Script Properties.');
  if (!key || String(key).trim() !== expected) throw new Error('Wrong or missing key.');
}

function checkUser_(user) {
  const users = String(readSettings_().users || '').split(',').map(s => s.trim()).filter(Boolean);
  if (users.indexOf(user) === -1) throw new Error('Unknown user "' + user + '". Choose a name in Settings.');
}

function checkQty_(qty) {
  const n = Number(qty);
  if (!(n >= 1 && n === Math.round(n))) throw new Error('The number of bottles must be 1 or more.');
  return n;
}

function isTrue_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- For Eric: run these from the editor ----------

/**
 * Run from the editor if the app says "Wrong or missing key".
 * Shows the stored key's length and first/last 2 characters (not the whole key),
 * so you can compare it with the one you're typing.
 */
function checkKeySetup() {
  const raw = PropertiesService.getScriptProperties().getProperty('APP_KEY');
  if (raw === null) { Logger.log('APP_KEY is not set in this project.'); return; }
  Logger.log('Stored length: ' + raw.length + ' characters');
  Logger.log('Starts with "' + raw.slice(0, 2) + '", ends with "' + raw.slice(-2) + '"');
  Logger.log(raw !== raw.trim() ? 'It has spaces or line breaks at the start or end (now ignored).' : 'No stray spaces.');
}

/** Run from the editor (select it, press Run) to see stock totals in the Execution log. */
function checkTotals() {
  const totals = {};
  table_('Stock').rows.forEach(r => {
    totals[r.location] = (totals[r.location] || 0) + Number(r.qty || 0);
  });
  Logger.log(JSON.stringify(totals));
  Logger.log('Phase 0 expects: {"Cellar":747,"Reserves":1715,"En Barrique":408,"Check":20}');
}
