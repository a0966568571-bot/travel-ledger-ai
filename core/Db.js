/**
 * Db.js — 以 Google 試算表當資料庫的存取層
 *
 * 設計重點：
 * 1. 一律用「欄位標題」讀寫，不用欄位順序。有人手動在試算表插欄、調換順序也不會壞。
 * 2. 所有寫入都包在 LockService 裡，兩個人同時記帳不會互相覆蓋。
 * 3. id 一律用 UUID，不靠「目前有幾列」推算，避免併發時撞號。
 * 4. 刪除一律是軟刪除（寫 deleted_at），可以還原。
 * 5. 每個請求只讀一次試算表，結果放在請求層快取，避免 Apps Script 的呼叫開銷。
 */

var SCHEMA_VERSION = 1;

var TABLES = {
  meta:           ['key', 'value'],
  trips:          ['id', 'name', 'start_date', 'end_date', 'base_currency',
                   'owner_email', 'created_at', 'deleted_at', 'me_member_id'],
  trip_currencies:['id', 'trip_id', 'code', 'rate_to_base'],
  members:        ['id', 'trip_id', 'name', 'email', 'active', 'created_at'],
  expenses:       ['id', 'trip_id', 'date', 'item', 'amount_minor', 'currency',
                   'rate_used', 'amount_base_minor', 'payer_member_id', 'category',
                   'note', 'split_method', 'split_meta', 'prepaid',
                   'receipt_id', 'receipt_url', 'created_by',
                   'created_at', 'updated_at', 'deleted_at'],
  splits:         ['id', 'expense_id', 'member_id', 'share_minor'],
  settlements:    ['id', 'trip_id', 'date', 'from_member_id', 'to_member_id',
                   'amount_minor', 'note', 'created_at', 'deleted_at'],
  budgets:        ['id', 'trip_id', 'category', 'amount_base_minor'],
  categories:     ['id', 'trip_id', 'name', 'sort', 'deleted_at']
};

var DEFAULT_CATEGORIES = ['餐飲', '交通', '住宿', '門票娛樂', '購物', '雜支'];

function bool_(v) {
  var s = String(v).toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

// ---------- 試算表存取 ----------

var __ssCache = null;
var __rowCache = {};

function getSpreadsheet_() {
  if (__ssCache) return __ssCache;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) {
    __ssCache = SpreadsheetApp.openById(id);
  } else {
    __ssCache = SpreadsheetApp.getActiveSpreadsheet();
    if (!__ssCache) {
      // 第一次使用：自動建立資料試算表與所有資料表，不需要先到編輯器手動執行 setup()
      setup();              // setup() 內部會把新試算表存進 __ssCache
      if (!__ssCache) throw new Error('無法建立資料試算表，請確認已授權雲端硬碟權限。');
    }
  }
  return __ssCache;
}

function getSheet_(name) {
  var ss = getSpreadsheet_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(TABLES[name]);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 讀出整張表，回傳物件陣列（以標題為 key）。同一次請求內只讀一次。 */
function readTable_(name) {
  if (__rowCache[name]) return __rowCache[name];
  var sh = getSheet_(name);
  var values = sh.getDataRange().getValues();
  if (values.length < 2) { __rowCache[name] = []; return []; }

  var headers = values[0].map(function (h) { return String(h).trim(); });
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (String(row[headers.indexOf('id')] || '').trim() === '' && name !== 'meta') continue;
    var obj = { __row: i + 1 };
    for (var c = 0; c < headers.length; c++) {
      if (headers[c]) obj[headers[c]] = row[c];
    }
    out.push(obj);
  }
  __rowCache[name] = out;
  return out;
}

function invalidateCache_(name) {
  if (name) { delete __rowCache[name]; bumpDataVersion_(); }
  else __rowCache = {};
}

// ---------- 跨請求快取（CacheService） ----------
// 每次寫入都換一個「資料版本號」，快取的 key 帶著版本號，所以寫入後舊快取自然不會再被用到。
// 直接在試算表上手動改資料不會換版本號，最多 10 分鐘快取過期後才看得到。
var CACHE_TTL_SEC = 600;
var CACHE_MAX_BYTES = 95000;   // CacheService 單筆上限 100KB

function scriptCache_() {
  try { return CacheService.getScriptCache(); } catch (e) { return null; }
}
function newVersion_() { return String(Date.now()) + '-' + Math.floor(Math.random() * 1e9); }
function dataVersion_() {
  var c = scriptCache_();
  if (!c) return '';
  try {
    var v = c.get('dataver');
    if (!v) { v = newVersion_(); c.put('dataver', v, 21600); }
    return v;
  } catch (e) { return ''; }
}
function bumpDataVersion_() {
  var c = scriptCache_();
  if (!c) return;
  try { c.put('dataver', newVersion_(), 21600); } catch (e) {}
}
/** 先取版本號再讀資料，這樣寫到一半被讀到的資料只會存在舊版本號底下，不會污染新版快取 */
function cachedJson_(key, build) {
  var c = scriptCache_();
  var ver = dataVersion_();
  if (!c || !ver) return build();
  var k = key + ':' + ver;
  try {
    var hit = c.get(k);
    if (hit) return JSON.parse(hit);
  } catch (e) {}
  var val = build();
  try {
    var s = JSON.stringify(val);
    var bytes = s.length + (s.match(/[^\x00-\x7f]/g) || []).length * 2;
    if (bytes < CACHE_MAX_BYTES) c.put(k, s, CACHE_TTL_SEC);
  } catch (e) {}
  return val;
}

function headerIndex_(sh) {
  var headers = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
  var map = {};
  headers.forEach(function (h, i) { if (String(h).trim()) map[String(h).trim()] = i + 1; });
  return map;
}

/**
 * 寫入時如果標題缺少 TABLES 定義的欄位，先補在最後面再寫。
 * 已部署的舊試算表因此不必手動重跑 setup()，新欄位也不會被默默丟掉。
 */
function ensureColumns_(sh, name, keys) {
  var idx = headerIndex_(sh);
  var defined = TABLES[name] || [];
  var missing = keys.filter(function (k) { return !idx[k] && defined.indexOf(k) >= 0; });
  if (!missing.length) return idx;
  var col = sh.getLastColumn();
  missing.forEach(function (k) { col += 1; sh.getRange(1, col).setValue(k); });
  return headerIndex_(sh);
}

function insert_(name, obj) {
  var sh = getSheet_(name);
  var idx = ensureColumns_(sh, name, Object.keys(obj));
  var width = sh.getLastColumn();
  var row = new Array(width).fill('');
  Object.keys(obj).forEach(function (k) {
    if (idx[k]) row[idx[k] - 1] = obj[k];
    // 標題裡沒有的欄位就忽略，不會讓寫入整個失敗
  });
  sh.appendRow(row);
  invalidateCache_(name);
  return obj;
}

function insertMany_(name, objs) {
  if (!objs.length) return;
  var sh = getSheet_(name);
  var keys = {};
  objs.forEach(function (o) { Object.keys(o).forEach(function (k) { keys[k] = true; }); });
  var idx = ensureColumns_(sh, name, Object.keys(keys));
  var width = sh.getLastColumn();
  var rows = objs.map(function (obj) {
    var row = new Array(width).fill('');
    Object.keys(obj).forEach(function (k) { if (idx[k]) row[idx[k] - 1] = obj[k]; });
    return row;
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, width).setValues(rows);
  invalidateCache_(name);
}

function update_(name, id, patch) {
  var sh = getSheet_(name);
  var idx = ensureColumns_(sh, name, Object.keys(patch));
  var rows = readTable_(name);
  var target = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === String(id)) { target = rows[i]; break; }
  }
  if (!target) throw new Error('找不到要更新的資料：' + name + '/' + id);
  Object.keys(patch).forEach(function (k) {
    if (idx[k]) sh.getRange(target.__row, idx[k]).setValue(patch[k]);
  });
  invalidateCache_(name);
  return true;
}

/** 依欄位值刪除多列（實體刪除，只用於 splits 這種附屬資料） */
function deleteWhere_(name, field, value) {
  var sh = getSheet_(name);
  var idx = headerIndex_(sh);
  var rows = readTable_(name);
  var toDelete = rows.filter(function (r) { return String(r[field]) === String(value); })
                     .map(function (r) { return r.__row; })
                     .sort(function (a, b) { return b - a; });   // 由下往上刪，列號才不會位移
  toDelete.forEach(function (rn) { sh.deleteRow(rn); });
  invalidateCache_(name);
  return toDelete.length;
}

/** 所有寫入都要包在這裡面 */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('系統忙碌中（可能有其他人正在記帳），請稍後再試一次。');
  }
  try {
    invalidateCache_();
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function uuid_() { return Utilities.getUuid(); }
function nowIso_() { return new Date().toISOString(); }

function isDeleted_(r) {
  return String(r.deleted_at || '').trim() !== '';
}

function num_(v) {
  var n = Number(v);
  return isFinite(n) ? n : 0;
}

function str_(v) {
  return v === null || v === undefined ? '' : String(v);
}

/** 試算表把 yyyy-mm-dd 讀成 Date 物件，統一轉回字串 */
function dateStr_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, tripTimeZone_(), 'yyyy-MM-dd');
  }
  return str_(v).slice(0, 10);
}

function tripTimeZone_() {
  return PropertiesService.getScriptProperties().getProperty('TIMEZONE') || 'Asia/Taipei';
}

// ---------- 初始化 ----------

/**
 * 第一次使用時手動執行一次：建立資料試算表與所有工作表。
 * 執行後會在記錄檔印出試算表網址。
 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SPREADSHEET_ID');
  var ss;
  if (id) {
    ss = SpreadsheetApp.openById(id);
  } else {
    ss = SpreadsheetApp.create('旅遊分帳資料庫');
    props.setProperty('SPREADSHEET_ID', ss.getId());
  }
  __ssCache = ss;

  Object.keys(TABLES).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.appendRow(TABLES[name]);
      sh.setFrozenRows(1);
    } else {
      // 已存在的表：只補上缺少的欄位，不動既有資料
      var existing = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0]
                       .map(function (h) { return String(h).trim(); });
      TABLES[name].forEach(function (col) {
        if (existing.indexOf(col) < 0) {
          sh.getRange(1, sh.getLastColumn() + 1).setValue(col);
        }
      });
    }
  });

  var def = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);

  invalidateCache_();
  bumpDataVersion_();
  var metaRows = readTable_('meta');
  if (!metaRows.some(function (r) { return r.key === 'schema_version'; })) {
    insert_('meta', { key: 'schema_version', value: SCHEMA_VERSION });
  }

  Logger.log('資料試算表已就緒：' + ss.getUrl());
  return ss.getUrl();
}
