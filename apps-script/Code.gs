/**
 * Cellar app – the API (Google Apps Script, bound to the Cellar Google Sheet).
 *
 * Phase 0: only reading works.
 *   GET  ?action=state&key=...   → wines, stock, bins, settings, last 50 log rows
 *   POST                          → not built yet (Phase 1 adds Drunk, Moved, Gave away, Undo)
 *
 * The secret key lives in Project Settings → Script Properties as APP_KEY.
 * It is never written in this file.
 *
 * Apps Script can't send HTTP error codes, so every reply is JSON with
 * "ok": true or "ok": false plus an "error" sentence.
 */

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
    const lock = LockService.getScriptLock();
    lock.waitLock(20000); // wait up to 20 s for another phone to finish
    try {
      // Phase 1 adds the actions here.
      throw new Error('Unknown action: ' + body.action);
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: err.message });
  }
}

// ---------- Reading ----------

function readState_() {
  const log = readTab_('Log');
  return {
    wines: readTab_('Wines'),
    stock: readTab_('Stock'),
    bins: readTab_('Bins'),
    settings: readSettings_(),
    log: log.slice(-50).reverse(), // newest first
    serverTime: new Date().toISOString(),
  };
}

/** Reads a tab into a list of objects keyed by the header row, so column order never matters. */
function readTab_(name) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sheet) throw new Error('Missing tab: ' + name);
  const values = sheet.getDataRange().getValues();
  const headers = values.shift().map(String);
  return values
    .filter(row => row.some(cell => cell !== ''))
    .map(row => {
      const obj = {};
      headers.forEach((h, i) => { if (h) obj[h] = row[i]; });
      return obj;
    });
}

function readSettings_() {
  const settings = {};
  readTab_('Settings').forEach(r => { if (r.key) settings[r.key] = r.value; });
  return settings;
}

// ---------- Helpers ----------

function checkKey_(key) {
  // trim() so a stray space or line break from copy-and-paste doesn't break it
  const expected = String(PropertiesService.getScriptProperties().getProperty('APP_KEY') || '').trim();
  if (!expected) throw new Error('APP_KEY is not set in Script Properties.');
  if (!key || String(key).trim() !== expected) throw new Error('Wrong or missing key.');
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
  readTab_('Stock').forEach(r => {
    totals[r.location] = (totals[r.location] || 0) + Number(r.qty || 0);
  });
  Logger.log(JSON.stringify(totals));
  Logger.log('Phase 0 expects: {"Cellar":747,"Reserves":1715,"En Barrique":408,"Check":20}');
}
