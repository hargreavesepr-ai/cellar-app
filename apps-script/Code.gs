/**
 * Cellar app – the API (Google Apps Script, bound to the Cellar Google Sheet).
 *
 *   GET  ?action=state&key=...        → wines, stock, bins, settings, last 100 log rows
 *   GET  ?action=drinks&key=...       → every bottle drunk or given away (for notes and yearly totals)
 *   POST {key, user, action, ...}      → one change per call, replies with the new state
 *
 * POST actions:
 *   drunk           {stock_id, qty}            take bottles out of a cellar bin
 *   gave_away       {stock_id, qty}            the same, logged as gave_away
 *   moved           {stock_id, qty, to_bin}    cellar bin → another cellar bin
 *   arrived         {stock_id, qty, to_bin}    Reserves or En Barrique → a cellar bin
 *   sent_to_storage {stock_id, qty}            En Barrique → Reserves
 *   undo            {log_id}                   reverse one of the recent changes
 *   rate            {log_id, rating, note}     the optional 1–5 rating on a "drunk" row
 *   rated           {wine_id, rating}          rate a wine without taking a bottle out
 *   check_pin       {pin}                      is this the admin PIN?
 *   added           {pin, wine_id | wine, location, bin, qty, delivery_due}   admin only
 *   adjusted        {pin, stock_id, new_qty}   admin only: correct a count after a stocktake
 *
 * Script Properties (Project Settings → Script Properties):
 *   APP_KEY    the secret key every request must carry
 *   ADMIN_PIN  the PIN for Added and Adjusted
 *
 * Also here, for the triggers (run installTriggers() once from the editor):
 *   onStockEdit    logs Eric's hand edits to the Stock tab as "sheet_edit"
 *   nightlyBackup  copies the whole Sheet to Drive as .xlsx at about 2am
 *   weeklyAlerts   emails alert_email on Monday morning if there's anything to report
 *
 * Apps Script can't send HTTP error codes, so every reply is JSON with
 * "ok": true, or "ok": false plus an "error" sentence that the app shows as it is.
 */

const UNDO_MAX_ACTIONS = 10;          // Undo is allowed for the last 10 actions…
const UNDO_MAX_HOURS = 24;            // …or the last 24 hours, whichever is fewer.
const LOG_ROWS_SENT = 100;            // how much history the app gets
const LOCATIONS = ['Cellar', 'Reserves', 'En Barrique', 'Check'];

// ---------- Entry points ----------

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    checkKey_(params.key);
    if (params.action === 'state') {
      return json_({ ok: true, state: readState_() });
    }
    if (params.action === 'drinks') {
      return json_({ ok: true, drinks: readDrinks_() });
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
        case 'gave_away':       result = takeOut_(body); break;
        case 'moved':           result = move_(body); break;
        case 'arrived':         result = arrived_(body); break;
        case 'sent_to_storage': result = sentToStorage_(body); break;
        case 'undo':            result = undo_(body); break;
        case 'rate':            result = rate_(body); break;
        case 'rated':           result = rated_(body); break;
        case 'check_pin':       checkPin_(body.pin); result = {}; break;
        case 'added':           checkPin_(body.pin); result = added_(body); break;
        case 'adjusted':        checkPin_(body.pin); result = adjusted_(body); break;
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

/** Drunk or Gave away: take qty bottles out of one cellar row. */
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

/** Moved to bin…: cellar bin → another cellar bin. */
function move_(body) {
  const from = findStockById_(body.stock_id);
  if (from.location !== 'Cellar') throw new Error('That bottle is not in the cellar.');
  return transfer_(body, from, 'Cellar', binCode_(body.to_bin), 'moved');
}

/** Arrived in cellar: from Reserves or En Barrique into a cellar bin. */
function arrived_(body) {
  const from = findStockById_(body.stock_id);
  if (from.location !== 'Reserves' && from.location !== 'En Barrique') {
    throw new Error('Only wine in reserves or en barrique can arrive in the cellar.');
  }
  return transfer_(body, from, 'Cellar', binCode_(body.to_bin), 'arrived');
}

/** Sent to storage: En Barrique → Reserves. */
function sentToStorage_(body) {
  const from = findStockById_(body.stock_id);
  if (from.location !== 'En Barrique') throw new Error('Only wine en barrique can be sent to storage.');
  return transfer_(body, from, 'Reserves', '', 'sent_to_storage');
}

/** Takes qty from one stock row and adds it to the same wine at another place, logging it. */
function transfer_(body, from, toLocation, toBin, action, note) {
  const qty = checkQty_(body.qty);
  if (qty > Number(from.qty)) throw new Error('Only ' + from.qty + ' left' + (from.bin ? ' in bin ' + from.bin : '') + '.');
  if (toLocation === from.location && toBin.toUpperCase() === String(from.bin || '').toUpperCase()) {
    throw new Error('It is already in bin ' + toBin + '.');
  }
  // Add first, then take away: taking away may delete the old row.
  addStock_(from.wine_id, toLocation, toBin, qty, body.user);
  changeStockQty_(findStockById_(from.stock_id), -qty, body.user);
  const logId = appendLog_({
    user: body.user, action: action, wine_id: from.wine_id, qty: qty,
    from_location: from.location, from_bin: from.bin || '', to_location: toLocation, to_bin: toBin,
    note: [note, from.delivery_due ? 'Was due ' + from.delivery_due : ''].filter(Boolean).join('; '),
  });
  return { log_id: logId };
}

/** Added (admin): a new purchase of an existing wine, or a brand-new wine. */
function added_(body, logNote) {
  const qty = checkQty_(body.qty);
  const location = String(body.location || '');
  if (['Cellar', 'Reserves', 'En Barrique'].indexOf(location) === -1) throw new Error('Choose where the wine is going.');
  const bin = location === 'Cellar' ? binCode_(body.bin) : '';

  let wineId = body.wine_id;
  let note = '';
  if (body.wine) {
    wineId = addWine_(body.wine);
    note = 'New wine';
  } else if (!table_('Wines').rows.some(r => r.wine_id === wineId)) {
    throw new Error('That wine is not in the Wines tab.');
  }
  addStock_(wineId, location, bin, qty, body.user,
    location === 'En Barrique' ? { delivery_due: String(body.delivery_due || '') } : {});
  const logId = appendLog_({
    user: body.user, action: 'added', wine_id: wineId, qty: qty, to_location: location, to_bin: bin, note: logNote || note,
  });
  return { log_id: logId, wine_id: wineId };
}

/** Adds a row to the Wines tab. Ids carry on from the highest (never reused). */
function addWine_(w) {
  const name = String(w.name || '').trim();
  if (!name) throw new Error('The new wine needs a name.');
  if (['Red', 'White', 'Sweet', 'Fortified'].indexOf(w.colour) === -1) throw new Error('Choose the colour of the new wine.');
  if (!w.group) throw new Error('Choose which group the new wine belongs to.');
  const wines = table_('Wines');
  const wineId = nextId_(wines.rows, 'wine_id', 'W', 3);
  const price = w.price_per_bottle_gbp === '' || w.price_per_bottle_gbp == null ? '' : Number(w.price_per_bottle_gbp);
  const size = Number(w.size_cl) || 75;
  appendRow_(wines, {
    wine_id: wineId, name: name, producer: w.producer || '', vintage: w.vintage || '',
    appellation: w.appellation || '', region: w.region || '', country: w.country || '',
    colour: w.colour, group: w.group, size_cl: size, shape: w.shape || 'Bordeaux',
    drink_from: w.drink_from || '', drink_to: w.drink_to || '',
    supplier: w.supplier || '',
    price_paid: price, currency: price === '' ? '' : '£', price_covers_bottles: price === '' ? '' : 1,
    price_per_bottle_gbp: price,
    price_per_75cl_gbp: price === '' ? '' : Math.round(price * 75 / size * 100) / 100,
    notes: w.notes || 'Added in the app ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'd MMM yyyy'),
  });
  return wineId;
}

/** Adjusted (admin): set a stock row to the counted number. 0 removes the row. */
function adjusted_(body, logNote) {
  const row = findStockById_(body.stock_id);
  const newQty = Number(body.new_qty);
  if (!(newQty >= 0 && newQty === Math.round(newQty))) throw new Error('The count must be 0 or more.');
  const oldQty = Number(row.qty);
  if (newQty === oldQty) throw new Error('That is already the count.');
  changeStockQty_(row, newQty - oldQty, body.user);
  const logId = appendLog_({
    user: body.user, action: 'adjusted', wine_id: row.wine_id, qty: newQty - oldQty,
    to_location: row.location, to_bin: row.bin || '',
    note: (logNote ? logNote + '. ' : '') + 'Count corrected from ' + oldQty + ' to ' + newQty + (row.delivery_due ? '; was due ' + row.delivery_due : ''),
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
  const due = (String(target.note || '').match(/was due (.+)$/i) || [])[1] || '';
  const extra = due ? { delivery_due: due } : {};
  switch (target.action) {
    case 'drunk':
    case 'gave_away':
      addStock_(target.wine_id, target.from_location, target.from_bin, qty, body.user);
      break;
    case 'moved':
    case 'arrived':
    case 'sent_to_storage':
      takeBack_(target, qty, body.user);
      addStock_(target.wine_id, target.from_location, target.from_bin, qty, body.user, extra);
      break;
    case 'added':
      takeBack_(target, qty, body.user);
      break;
    case 'rated':
      break;                     // no stock changed; marking it undone removes the rating
    case 'adjusted':
      if (qty > 0) takeBack_(target, qty, body.user);
      else addStock_(target.wine_id, target.to_location, target.to_bin, -qty, body.user, extra);
      break;
    default:
      throw new Error('A "' + target.action + '" change can\'t be undone in the app.');
  }

  setCell_(log, target, 'undone', true);
  const logId = appendLog_({
    user: body.user, action: 'undo', wine_id: target.wine_id, qty: Math.abs(qty),
    from_location: target.to_location, from_bin: target.to_bin,
    to_location: target.from_location, to_bin: target.from_bin,
    note: 'Undid ' + target.log_id,
  });
  return { log_id: logId, undid: target.log_id };
}

/** For undo: takes qty back out of where a change put it, checking it's still there. */
function takeBack_(target, qty, user) {
  const there = findStock_(target.wine_id, target.to_location, target.to_bin);
  if (!there || Number(there.qty) < qty) {
    const where = target.to_bin ? 'Bin ' + target.to_bin : (target.to_location || 'That place');
    throw new Error(where + ' no longer has those bottles, so this can\'t be undone here.');
  }
  changeStockQty_(there, -qty, user);
}

/** Rated: a 1–5 star rating for a wine, without taking a bottle out of stock. */
function rated_(body) {
  if (!table_('Wines').rows.some(r => r.wine_id === body.wine_id)) throw new Error('That wine is not in the Wines tab.');
  const rating = Number(body.rating);
  if (!(rating >= 1 && rating <= 5 && rating === Math.round(rating))) throw new Error('The rating must be 1 to 5 stars.');
  const logId = appendLog_({ user: body.user, action: 'rated', wine_id: body.wine_id, rating: rating });
  return { log_id: logId };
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

/** Adds qty to the wine's row at that location and bin, or creates the row (with any extra fields). */
function addStock_(wineId, location, bin, qty, user, extra) {
  if (LOCATIONS.indexOf(location) === -1) throw new Error('Unknown location: ' + location);
  const existing = findStock_(wineId, location, bin);
  if (existing) {
    changeStockQty_(existing, qty, user);
    return;
  }
  const stock = table_('Stock');
  appendRow_(stock, Object.assign({
    stock_id: nextId_(stock.rows, 'stock_id', 'S', 4),
    wine_id: wineId, location: location, bin: bin || '', qty: qty,
    updated: new Date(), updated_by: user,
  }, extra || {}));
}

/** The bin's code as the Bins tab spells it, whatever the capitals: " d-3 " → "D-3", "i-pegs" → "I-Pegs". */
function binCode_(bin) {
  const code = String(bin || '').trim().toUpperCase();
  const found = table_('Bins').rows.find(r => String(r.bin).toUpperCase() === code);
  if (!found) throw new Error(code ? 'There is no bin called "' + code + '".' : 'Choose a bin first.');
  return String(found.bin);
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
    log: strip(table_('Log').rows.slice(-LOG_ROWS_SENT).reverse()), // newest first
    serverTime: new Date().toISOString(),
  };
}

/** Every bottle drunk or given away, and every rating on its own, not undone, oldest first. */
function readDrinks_() {
  return table_('Log').rows
    .filter(r => ['drunk', 'gave_away', 'rated'].indexOf(r.action) !== -1 && !isTrue_(r.undone))
    .map(r => ({
      log_id: r.log_id, timestamp: r.timestamp, user: r.user, action: r.action, wine_id: r.wine_id,
      qty: r.qty, from_bin: r.from_bin, rating: r.rating, note: r.note,
    }));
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

function checkPin_(pin) {
  const expected = String(PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || '').trim();
  if (!expected) throw new Error('ADMIN_PIN is not set in Script Properties.');
  if (!pin || String(pin).trim() !== expected) throw new Error('That PIN is not right.');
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

// =====================================================================
// Triggers. Run installTriggers() once from the editor to set them up.
// =====================================================================

/** Sets up (or resets) the three triggers. Safe to run again. */
function installTriggers() {
  const handlers = ['onStockEdit', 'nightlyBackup', 'weeklyAlerts'];
  ScriptApp.getProjectTriggers()
    .filter(t => handlers.indexOf(t.getHandlerFunction()) !== -1)
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onStockEdit').forSpreadsheet(SpreadsheetApp.getActive()).onEdit().create();
  ScriptApp.newTrigger('nightlyBackup').timeBased().everyDays(1).atHour(2).create();
  ScriptApp.newTrigger('weeklyAlerts').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).create();
  Logger.log('Triggers installed: Stock edits are logged, backups at about 2am, alerts on Monday mornings.');
}

/**
 * Logs a hand edit to the Stock tab as a "sheet_edit" row, so hotfixes are traceable.
 * (Only fires for people editing; the app's own writes don't trigger it.)
 */
function onStockEdit(e) {
  if (!e || !e.range || e.range.getSheet().getName() !== 'Stock') return;
  const range = e.range;
  const stock = table_('Stock');
  let note;
  if (range.getNumRows() === 1 && range.getNumColumns() === 1) {
    const header = stock.headers[range.getColumn() - 1] || 'column ' + range.getColumn();
    note = 'Stock!' + range.getA1Notation() + ' (' + header + '): "' +
      (e.oldValue === undefined ? '' : e.oldValue) + '" → "' + (e.value === undefined ? '' : e.value) + '"';
  } else {
    note = 'Stock!' + range.getA1Notation() + ': several cells changed';
  }
  const row = stock.rows.find(r => r._row === range.getRow());
  appendLog_({
    user: 'Eric', action: 'sheet_edit', wine_id: row ? row.wine_id : '',
    note: note + (e.user && e.user.getEmail && e.user.getEmail() ? ' (' + e.user.getEmail() + ')' : ''),
  });
}

/** Saves the whole Sheet as .xlsx in the backup_folder on Drive, keeping the newest backup_keep. */
function nightlyBackup() {
  const ss = SpreadsheetApp.getActive();
  const settings = readSettings_();
  const folderName = String(settings.backup_folder || 'Cellar backups');
  const keep = Number(settings.backup_keep) || 30;
  const folders = DriveApp.getFoldersByName(folderName);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);

  const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx';
  const blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob();
  const day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  blob.setName('Cellar backup ' + day + '.xlsx');
  folder.createFile(blob);

  // Keep the newest `keep` backups; older ones go to the Drive bin.
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (/^Cellar backup \d{4}-\d{2}-\d{2}\.xlsx$/.test(f.getName())) files.push(f);
  }
  files.sort((a, b) => b.getName().localeCompare(a.getName()));
  files.slice(keep).forEach(f => f.setTrashed(true));
}

/** Monday email to alert_email, sent only if there's something to report. */
function weeklyAlerts() {
  const settings = readSettings_();
  const to = String(settings.alert_email || '').trim();
  if (!to) return;
  const sections = alertSections_();
  if (!sections.length) return;
  const body = sections.map(s => s.title + '\n' + s.lines.map(l => '  • ' + l).join('\n')).join('\n\n');
  MailApp.sendEmail(to, 'Cellar: ' + sections.map(s => s.title.toLowerCase()).join(', '),
    'This week in the cellar app:\n\n' + body + '\n\nFix anything in the Sheet, or in the app.');
}

/** What the weekly email would say. Run this from the editor to preview it in the log. */
function previewWeeklyAlerts() {
  const sections = alertSections_();
  Logger.log(sections.length ? JSON.stringify(sections, null, 2) : 'Nothing to report this week.');
}

function alertSections_() {
  const wines = {};
  table_('Wines').rows.forEach(w => { wines[w.wine_id] = w; });
  const stock = table_('Stock').rows;
  const settings = readSettings_();
  const year = new Date().getFullYear();
  const title = id => {
    const w = wines[id];
    return w ? (w.name + (w.vintage ? ' ' + w.vintage : '')) : id;
  };
  const sections = [];
  const add = (heading, lines) => { if (lines.length) sections.push({ title: heading, lines: lines }); };

  // Cellar totals per wine
  const cellar = {};
  stock.filter(s => s.location === 'Cellar').forEach(s => { cellar[s.wine_id] = (cellar[s.wine_id] || 0) + Number(s.qty); });

  add('Drinking window has ended', Object.keys(cellar)
    .filter(id => wines[id] && Number(wines[id].drink_to) && Number(wines[id].drink_to) < year)
    .map(id => title(id) + ' – window ended ' + wines[id].drink_to + ', ' + cellar[id] + ' in the cellar'));

  add('Last bottle in the cellar', Object.keys(cellar)
    .filter(id => cellar[id] === 1)
    .map(id => title(id)));

  add('En barrique, due date has passed', stock
    .filter(s => s.location === 'En Barrique' && dueHasPassed_(s.delivery_due))
    .map(s => title(s.wine_id) + ' – ' + s.qty + ', due ' + s.delivery_due));

  // Bins over capacity
  const used = {}, count = {};
  stock.filter(s => s.location === 'Cellar').forEach(s => {
    const w = wines[s.wine_id];
    const slot = Number(settings['slot_' + (w && w.shape)]) || 1;
    used[s.bin] = (used[s.bin] || 0) + Number(s.qty) * slot;
    count[s.bin] = (count[s.bin] || 0) + Number(s.qty);
  });
  add('Bins over their estimated capacity', table_('Bins').rows
    // over only if there are more bottles than it holds, or wide bottles need over 1 space extra
    .filter(b => count[b.bin] > Number(b.capacity_75cl) || used[b.bin] > Number(b.capacity_75cl) + 1)
    .map(b => b.bin + ' – about ' + Math.round(used[b.bin]) + ' in a space for ' + b.capacity_75cl));

  add('Log rows marked as errors', table_('Log').rows
    .filter(r => /error/i.test(String(r.note || '')))
    .map(r => r.log_id + ': ' + r.note));

  add('Stock still marked "Check"', stock
    .filter(s => s.location === 'Check')
    .map(s => title(s.wine_id) + ' – ' + s.qty + (s.note ? ' (' + s.note + ')' : '')));

  return sections;
}

/** "Summer 2026", "Spring 2025", "March 2026" or "2026": has that time ended? */
function dueHasPassed_(due) {
  const text = String(due || '');
  const year = Number((text.match(/(19|20)\d\d/) || [])[0]);
  if (!year) return false;
  const lower = text.toLowerCase();
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const seasonEnd = { spring: 5, summer: 8, autumn: 11, fall: 11, winter: 2 };   // month after which it's over (0-based)
  let endMonth = 11;
  Object.keys(seasonEnd).forEach(s => { if (lower.indexOf(s) !== -1) endMonth = seasonEnd[s]; });
  months.forEach((m, i) => { if (lower.indexOf(m) !== -1) endMonth = i; });
  const end = new Date(lower.indexOf('winter') !== -1 ? year + 1 : year, endMonth + 1, 1);
  return new Date() >= end;
}

// =====================================================================
// One-off: rename the bins to "column letter – row number" (C4 → D-3).
// =====================================================================

/**
 * Run ONCE from the editor (choose renameBinsToExcelStyle, press Run).
 *
 * Old codes are row letter + column number (C4 = row C, column 4).
 * New codes are column letter, dash, row number (D-3 = column D, row 3) – the same bin.
 * It changes, all together:
 *   Bins tab   bin, row (A–F → 1–6), col (1–12 → A–L), spans
 *   Stock tab  bin
 *   Log tab    from_bin and to_bin, so the history uses the new codes too
 * It makes a backup in Drive first, refuses to run twice, and logs one sheet_edit row.
 * previewBinRename() shows the full list of changes without changing anything.
 */
function renameBinsToExcelStyle() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const bins = table_('Bins');
    const map = binRenameMap_(bins.rows);
    if (!map) { Logger.log('The bins already use the new codes, so nothing was changed.'); return; }

    try { nightlyBackup(); Logger.log('Backup saved in Drive first.'); }
    catch (err) { throw new Error('Could not make a backup first, so nothing was changed: ' + err.message); }

    const OLD_ROWS = 'ABCDEF', COLS = 'ABCDEFGHIJKL';
    bins.rows.forEach(b => {
      const rowIdx = OLD_ROWS.indexOf(String(b.row).toUpperCase());
      setCell_(bins, b, 'bin', map[b.bin]);
      setCell_(bins, b, 'row', rowIdx + 1);
      setCell_(bins, b, 'col', COLS[Number(b.col) - 1]);
      if (b.spans) {
        setCell_(bins, b, 'spans', String(b.spans).split(/\s*[–-]\s*/).map(c => map[c] || renameCode_(c)).join('–'));
      }
    });

    const stock = table_('Stock');
    let stockChanged = 0;
    stock.rows.forEach(r => {
      if (r.bin && map[String(r.bin).toUpperCase()]) { setCell_(stock, r, 'bin', map[String(r.bin).toUpperCase()]); stockChanged++; }
    });

    const log = table_('Log');
    let logChanged = 0;
    log.rows.forEach(r => {
      ['from_bin', 'to_bin'].forEach(h => {
        const old = String(r[h] || '').toUpperCase();
        if (old && map[old]) { setCell_(log, r, h, map[old]); logChanged++; }
      });
    });

    appendLog_({ user: 'Eric', action: 'sheet_edit',
      note: 'Bins renamed to column letter – row number (e.g. C4 → D-3): ' +
        Object.keys(map).length + ' bins, ' + stockChanged + ' stock rows, ' + logChanged + ' log cells' });
    SpreadsheetApp.flush();
    Logger.log('Done: ' + Object.keys(map).length + ' bins, ' + stockChanged + ' stock rows and ' + logChanged + ' log cells renamed.');
  } finally {
    lock.releaseLock();
  }
}

/** Shows every old → new code in the log, without changing anything. */
function previewBinRename() {
  const map = binRenameMap_(table_('Bins').rows);
  Logger.log(map ? Object.keys(map).map(k => k + ' → ' + map[k]).join(', ') : 'The bins already use the new codes.');
}

/** { C4: 'D-3', … } for every bin, or null if the Bins tab already uses the new codes. */
function binRenameMap_(rows) {
  if (rows.some(b => String(b.bin).indexOf('-') !== -1)) return null;
  const map = {};
  rows.forEach(b => { map[String(b.bin).toUpperCase()] = renameCode_(b.bin); });
  return map;
}

/** "C4" → "D-3": row letter + column number becomes column letter – row number. */
function renameCode_(code) {
  const m = String(code).toUpperCase().match(/^([A-F])(\d{1,2})$/);
  if (!m) throw new Error('Unexpected bin code "' + code + '" – nothing was changed.');
  return 'ABCDEFGHIJKL'.charAt(Number(m[2]) - 1) + '-' + ('ABCDEF'.indexOf(m[1]) + 1);
}

// =====================================================================
// One-off: the wine room changes from the stocktake on 26 Dec 2026.
// =====================================================================

const STOCKTAKE = 'Stocktake 26 Dec 2026';

/** Bins to add: pegs above the worktop and magnum trays on it. */
const STOCKTAKE_BINS = ['I', 'J', 'K', 'L'].map(c => ({
  bin: c + '-Pegs', wall: 'Right', row: '', col: c, kind: 'Peg column', capacity_75cl: 12,
  height: 'Above the worktop (≈0.95–2.1 m)', default_group: 'Drinking soon / overflow',
  note: (c === 'I' ? '6 sets of pegs × 2 bottles, ' : '') + 'above ' + c + '-5/' + c + '-6. 75cl only',
})).concat([{
  bin: 'Trays', wall: 'Right', row: '', col: '', kind: 'Magnum trays (movable)', capacity_75cl: 12,
  height: 'On the worktop (≈0.85 m)', default_group: 'Magnums',
  note: '2 trays, 3 magnums each, Velcro bottoms',
}]);

/** The numbered changes in the handover: [number, wine_id, bottles, from bin, to bin]. No "to" = remove them all. */
const STOCKTAKE_CHANGES = [
  [1, 'W058', 9, 'L-5', 'G-4'], [2, 'W137', 5, 'J-5', 'G-4'], [3, 'W030', 2, 'L-5', 'G-4'],
  [4, 'W138', 1, 'K-5', 'J-5'], [5, 'W281', 1, 'J-6', 'K-6'], [6, 'W280', 2, 'I-6', 'J-6'],
  [7, 'W274', 5, 'L-6', 'I-5'], [8, 'W276', 1, 'K-6', 'L-6'], [9, 'W288', 2, 'H-6', 'I-6'],
  [10, 'W028', 7, 'L-5', 'K-5'], [11, 'W287', 6, 'H-1', 'G-6'],
  [12, 'W213', 2, 'G-4', 'Trays'], [13, 'W213', 1, 'G-6', 'Trays'], [14, 'W214', 3, 'G-4', 'Trays'], [15, 'W217', 3, 'G-4', 'Trays'],
  [16, 'W042', 6, 'B-3', 'B-5'], [17, 'W040', 1, 'B-2', 'A-2'], [18, 'W037', 1, 'B-2', 'A-5'],
  [19, 'W068', 8, 'E-5', ''], [20, 'W122', 8, 'E-5', ''],
];

/** Every move into or out of G-4, held back until Eric has looked at what's really in it. */
const STOCKTAKE_G4 = [1, 2, 3, 12, 14, 15];

/** Lists what applyStocktake26Dec() would do, without changing anything. */
function previewStocktake26Dec() { stocktake_(true, null); }

/** Lists the G-4 moves that were held back, without changing anything. */
function previewStocktakeG4() { stocktake_(true, STOCKTAKE_G4); }

/** The G-4 moves. Only run this once Eric has checked that G-4 matches the handover. */
function applyStocktakeG4() { runStocktake_(STOCKTAKE_G4); }

/**
 * Just two of those moves: 2 Lanessan and 3 Montaiguillon magnums, G-4 → Trays. Dad says (26 Dec 2026)
 * the trays hold 3 of each. The other magnums, 3 Courlat, stay in G-4 in the Sheet until someone finds them.
 */
const STOCKTAKE_TRAYS = [12, 15];
function previewTrayMagnums() { stocktake_(true, STOCKTAKE_TRAYS); }
function applyTrayMagnums() { runStocktake_(STOCKTAKE_TRAYS); }

/**
 * Run from the editor (choose applyStocktake26Dec, press Run). It backs up first, then makes each
 * change with the same functions the app uses, one Log row each. A change whose bottles aren't where
 * the handover says is skipped and listed. The G-4 moves are left out (see applyStocktakeG4). Safe to run again: anything already logged is left alone.
 */
function applyStocktake26Dec() { runStocktake_(null); }

function runStocktake_(only) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    try { nightlyBackup(); Logger.log('Backup saved in Drive first.'); }
    catch (err) { throw new Error('Could not make a backup first, so nothing was changed: ' + err.message); }
    stocktake_(false, only);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/** only = the numbers of the changes to make, or null for the main stocktake (everything but the G-4 moves). */
function stocktake_(preview, only) {
  const user = 'Eric';
  const logged = table_('Log').rows.map(r => String(r.note || ''));
  const done = [], skipped = [], already = [];
  const wines = {};
  table_('Wines').rows.forEach(w => { wines[w.wine_id] = w.name + (w.vintage ? ' ' + w.vintage : ''); });
  const contents = () => {
    const c = {};
    table_('Stock').rows.filter(r => r.location === 'Cellar').forEach(r => { (c[r.bin] = c[r.bin] || []).push((wines[r.wine_id] || r.wine_id) + ' ×' + r.qty); });
    return c;
  };
  const total = () => table_('Stock').rows.filter(r => r.location === 'Cellar').reduce((t, r) => t + Number(r.qty), 0);
  const before = contents(), totalBefore = total();

  // Each change has its own tag, e.g. "Stocktake 26 Dec 2026 #5:", so it can never be made twice.
  const step = (tag, what, check, change) => {
    const note = STOCKTAKE + ' ' + tag + ': ';
    if (logged.some(n => n.indexOf(note) === 0)) { already.push(tag + ' ' + what); return; }
    const problem = check();
    if (problem) { skipped.push(tag + ' ' + what + ' – ' + problem); return; }
    if (!preview) {
      try { change(note); } catch (err) { skipped.push(tag + ' ' + what + ' – ' + err.message); return; }
    }
    done.push(tag + ' ' + what);
  };

  if (!only) STOCKTAKE_BINS.forEach(b => step('A ' + b.bin, 'add bin ' + b.bin,
    () => table_('Bins').rows.some(r => String(r.bin).toUpperCase() === b.bin.toUpperCase()) ? 'the bin is already there' : '',
    note => { appendRow_(table_('Bins'), b); appendLog_({ user: user, action: 'sheet_edit', note: note + 'added bin ' + b.bin }); }));

  STOCKTAKE_CHANGES.filter(c => only ? only.indexOf(c[0]) !== -1 : STOCKTAKE_G4.indexOf(c[0]) === -1).forEach(([n, id, qty, from, to]) => {
    const row = () => findStock_(id, 'Cellar', from);
    step('#' + n, (wines[id] || id) + ' ×' + qty + ', ' + from + ' → ' + (to || 'removed'),
      () => {
        const r = row(), have = r ? Number(r.qty) : 0;
        if (have < qty) return from + ' holds ' + have;
        if (!to && have !== qty) return from + ' holds ' + have + ', not ' + qty;
        return '';
      },
      note => {
        if (to) transfer_({ user: user, qty: qty }, row(), 'Cellar', binCode_(to), 'moved', note + from + ' → ' + to);
        else adjusted_({ user: user, stock_id: row().stock_id, new_qty: 0 }, note + 'Missing at stocktake 26 Dec 2026');
      });
  });

  if (!only) step('D', 'new wine: Quinta do Vesuvio Vintage Port 1990 ×3 in J-5',
    () => table_('Wines').rows.some(w => /vesuvio/i.test(w.name) && Number(w.vintage) === 1990 && Number(w.size_cl) === 75) ? 'it is already in the Wines tab' : '',
    note => added_({ user: user, qty: 3, location: 'Cellar', bin: 'J-5', wine: {
      name: 'Quinta do Vesuvio Vintage Port', producer: 'Quinta do Vesuvio (Symington)', vintage: 1990,
      region: 'Douro', country: 'Portugal', colour: 'Fortified', group: 'Vintage port', size_cl: 75, shape: 'Bordeaux',
      drink_from: 2015, drink_to: 2035,
      notes: 'Found during stocktake 26 Dec 2026; not on any previous list. Drinking window is an estimate from old tasting notes',
    } }, note + 'New wine'));

  if (!only) step('#21', "Churchill's Vintage Port (half): vintage 2018 → 2016",
    () => {
      const w = table_('Wines').rows.find(x => x.wine_id === 'W276');
      return !w ? 'W276 is missing' : Number(w.vintage) !== 2018 ? 'its vintage is ' + w.vintage : '';
    },
    note => {
      const t = table_('Wines');
      setCell_(t, t.rows.find(x => x.wine_id === 'W276'), 'vintage', 2016);
      appendLog_({ user: user, action: 'sheet_edit', wine_id: 'W276', note: note + 'W276 vintage "2018" → "2016"' });
    });

  if (!only) step('#22', "Churchill's Vintage Port 2016 (half): drink by 2041 → 2046",
    () => {
      const w = table_('Wines').rows.find(x => x.wine_id === 'W276');
      return !w ? 'W276 is missing' : Number(w.drink_to) !== 2041 ? 'its drink_to is ' + w.drink_to : '';
    },
    note => {
      const t = table_('Wines'), w = t.rows.find(x => x.wine_id === 'W276');
      setCell_(t, w, 'drink_to', 2046);
      setCell_(t, w, 'notes', [w.notes, 'Drinking window reviewed Dec 2026 for the 2016 vintage (estimate)'].filter(Boolean).join('; '));
      appendLog_({ user: user, action: 'sheet_edit', wine_id: 'W276', note: note + 'W276 drink_to "2041" → "2046"' });
    });

  if (!only) Logger.log('HELD BACK until Eric has looked at G-4 (run applyStocktakeG4 afterwards): changes #' + STOCKTAKE_G4.join(', #'));
  Logger.log((preview ? 'PREVIEW – nothing has been changed. Would do ' : 'DONE ') + done.length + ':\n' + done.join('\n'));
  if (already.length) Logger.log('Already done earlier, left alone: ' + already.length + '\n' + already.join('\n'));
  Logger.log(skipped.length ? 'SKIPPED – for Eric to look at:\n' + skipped.join('\n') : 'Nothing was skipped.');
  if (preview) { Logger.log('Cellar total now: ' + totalBefore); return; }
  table_('Wines').rows.forEach(w => { wines[w.wine_id] = w.name + (w.vintage ? ' ' + w.vintage : ''); });
  const after = contents();
  const bins = Object.keys(Object.assign({}, before, after)).filter(b => (before[b] || []).join() !== (after[b] || []).join()).sort();
  Logger.log('BEFORE AND AFTER\n' + bins.map(b => b + '\n   before: ' + ((before[b] || []).join(', ') || 'empty') + '\n   after:  ' + ((after[b] || []).join(', ') || 'empty')).join('\n'));
  Logger.log('Cellar total: ' + totalBefore + ' → ' + total());
}

// ---------- One-off: Dad's corrections to the bins, 26 Dec 2026 ----------

const DAD_BINS = [
  { bin: 'G-2', capacity_75cl: 16, note: 'Peg board: 8 pegs, 2 bottles deep' },
  { bin: 'G-4', capacity_75cl: 30, note: 'One double bin, the largest in the room' },
  { bin: 'Trays', capacity_75cl: 16, note: '2 trays, 4 magnums each, Velcro bottoms' },
];

/** Lists what applyDadsBins() would change, without changing anything. */
function previewDadsBins() { dadsBins_(true); }

/** Run from the editor: corrects how much G-2, G-4 and Trays hold. No bottles move. Safe to run again. */
function applyDadsBins() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    dadsBins_(false);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function dadsBins_(preview) {
  const t = table_('Bins'), done = [];
  DAD_BINS.forEach(d => {
    const b = t.rows.find(r => String(r.bin).toUpperCase() === d.bin.toUpperCase());
    if (!b) { Logger.log('SKIPPED: there is no bin ' + d.bin); return; }
    if (Number(b.capacity_75cl) === d.capacity_75cl && b.note === d.note) return;
    const what = d.bin + ' holds ' + b.capacity_75cl + ' → ' + d.capacity_75cl;
    if (!preview) {
      setCell_(t, b, 'capacity_75cl', d.capacity_75cl);
      setCell_(t, b, 'note', d.note);
      appendLog_({ user: 'Eric', action: 'sheet_edit', note: "Dad's corrections 26 Dec 2026: " + what });
    }
    done.push(what);
  });
  Logger.log((preview ? 'PREVIEW – nothing has been changed. Would do:\n' : 'DONE:\n') + (done.join('\n') || 'nothing, it is already right'));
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
}
