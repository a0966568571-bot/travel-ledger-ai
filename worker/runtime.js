// ===== runtime.js — 把 Apps Script 環境換成 Cloudflare Workers + D1 =====
// 這段會被 tools/build.mjs 接在 core/*.js 後面，組成一個模組。
// 後面宣告的同名函式會蓋掉 core/Db.js 裡依賴 Google 試算表的版本。
//
// 做法：每個請求開始時把資料表全部讀進記憶體（__rowCache），
// 核心邏輯照舊同步執行，所有寫入記在 __journal，請求結束時一次批次寫回 D1。

var __journal = [];

// ---- Apps Script 服務的替身 ----
var Session = { getActiveUser: function () { return { getEmail: function () { return ''; } }; } };
var PropertiesService = { getScriptProperties: function () { return { getProperty: function () { return null; }, setProperty: function () {} }; } };
var CacheService = { getScriptCache: function () { return null; } };
var Logger = { log: function () {} };
var Utilities = {
  getUuid: function () { return crypto.randomUUID(); },
  formatDate: function (d, tz, pattern) {
    var parts = {};
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(d).forEach(function (p) { parts[p.type] = p.value; });
    return pattern.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
                  .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
  }
};

// ---- 資料存取：蓋掉 core/Db.js 的試算表版本 ----
function readTable_(name) {
  if (!__rowCache[name]) __rowCache[name] = [];
  return __rowCache[name];
}
function invalidateCache_() { /* 記憶體就是最新資料，不需要清快取 */ }
function bumpDataVersion_() {}
function getSheet_() { throw new Error('Workers 版沒有試算表'); }
function getSpreadsheet_() { throw new Error('Workers 版沒有試算表'); }
function setup() { return 'd1'; }
function withLock_(fn) { return fn(); }

function cleanRow_(name, obj) {
  var cols = TABLES[name] || Object.keys(obj);
  var row = {};
  cols.forEach(function (c) {
    if (obj[c] === undefined) return;
    var v = obj[c];
    if (typeof v === 'boolean') v = v ? 'TRUE' : 'FALSE';
    else if (v instanceof Date) v = v.toISOString();
    else if (v !== null && typeof v === 'object') v = JSON.stringify(v);
    row[c] = v;
  });
  return row;
}

function insert_(name, obj) {
  var row = cleanRow_(name, obj);
  readTable_(name).push(row);
  __journal.push({ op: 'insert', table: name, row: row });
  return obj;
}
function insertMany_(name, objs) { objs.forEach(function (o) { insert_(name, o); }); }

function update_(name, id, patch) {
  var rows = readTable_(name);
  var target = null;
  for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) { target = rows[i]; break; }
  if (!target) throw new Error('找不到要更新的資料：' + name + '/' + id);
  var clean = cleanRow_(name, patch);
  Object.keys(clean).forEach(function (k) { target[k] = clean[k]; });
  __journal.push({ op: 'update', table: name, id: String(id), patch: clean });
  return true;
}

function deleteWhere_(name, field, value) {
  var rows = readTable_(name);
  var keep = rows.filter(function (r) { return String(r[field]) !== String(value); });
  var n = rows.length - keep.length;
  __rowCache[name] = keep;
  __journal.push({ op: 'delete', table: name, field: field, value: String(value) });
  return n;
}

// ---- 收據：存在 D1 的 receipts 表（base64），不再用 Google 雲端硬碟 ----
var RECEIPT_MAX_B64 = 1500000;   // 約 1.1 MB 的圖片；前端已先壓到長邊 1600px

function apiUploadReceipt(expenseId, dataUrl, filename) {
  return respond_(function () {
    var e = findById_('expenses', expenseId);
    if (!e || isDeleted_(e)) throw new Error('找不到這筆紀錄');
    var m = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
    if (!m) throw new Error('只能上傳圖片');
    if (m[2].length > RECEIPT_MAX_B64) throw new Error('照片太大，請重拍或選小一點的圖');
    if (str_(e.receipt_id)) __journal.push({ op: 'delete', table: 'receipts', field: 'id', value: str_(e.receipt_id) });
    var rid = uuid_();
    __journal.push({ op: 'insert', table: 'receipts', row: { id: rid, expense_id: str_(expenseId), mime: m[1], data: m[2], created_at: nowIso_() } });
    var url = '/receipt/' + rid;
    update_('expenses', expenseId, { receipt_id: rid, receipt_url: url, updated_at: nowIso_() });
    return { receiptId: rid, receiptUrl: url };
  });
}

function apiDeleteReceipt(expenseId) {
  return respond_(function () {
    var e = findById_('expenses', expenseId);
    if (!e) throw new Error('找不到這筆紀錄');
    if (str_(e.receipt_id)) __journal.push({ op: 'delete', table: 'receipts', field: 'id', value: str_(e.receipt_id) });
    update_('expenses', expenseId, { receipt_id: '', receipt_url: '', updated_at: nowIso_() });
    return true;
  });
}

// ---- 匯出：改成 CSV（Excel 可直接開），由前端下載 ----
function csvCell_(v) {
  var s = String(v === null || v === undefined ? '' : v);
  // 防 CSV 公式注入：開頭是 = + - @ 的文字前面加單引號
  if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function apiExportCsv(tripId, claimedMemberId) {
  return respond_(function () {
    var b = buildTripBundle_(tripId, claimedMemberId);
    var base = b.trip.baseCurrency;
    var name = {}; b.members.forEach(function (m) { name[m.id] = m.name; });
    var money = function (minor, c) { return minorToNumber(minor, c); };
    var lines = [];
    var row = function (arr) { lines.push(arr.map(csvCell_).join(',')); };
    row(['明細']);
    row(['日期', '項目', '分類', '原幣金額', '幣別', '匯率', base + ' 金額', '付款人', '分攤', '備註']);
    b.expenses.slice().sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; }).forEach(function (e) {
      row([e.date, e.item, e.category, money(e.amountMinor, e.currency), e.currency, e.rateUsed,
           money(e.amountBaseMinor, base), name[e.payerMemberId] || '',
           e.splits.map(function (s) { return (name[s.memberId] || '?') + ' ' + money(s.shareMinor, base); }).join('、'),
           e.note]);
    });
    row([]);
    row(['每人淨額（正數＝應收）']);
    (b.balances || []).forEach(function (x) { row([x.name, money(x.netMinor, base)]); });
    row([]);
    row(['建議轉帳']);
    (b.transfers || []).forEach(function (t) { row([t.fromName, '→', t.toName, money(t.amountMinor, base)]); });
    var stamp = Utilities.formatDate(new Date(), tripTimeZone_(), 'yyyyMMdd-HHmm');
    return { fileName: b.trip.name + '_分帳報表_' + stamp + '.csv', csv: '\ufeff' + lines.join('\r\n') };
  });
}

// ---- 給 worker/index.js 用的進出口 ----
function __run(tables, fn, args) {
  __rowCache = tables;
  __journal = [];
  var result = fn.apply(null, args || []);
  var journal = __journal;
  __journal = [];
  return { result: result, journal: journal };
}

var API = {
  apiBootstrap: apiBootstrap, apiGetTrip: apiGetTrip, apiCreateTrip: apiCreateTrip,
  apiUpdateTrip: apiUpdateTrip, apiDeleteTrip: apiDeleteTrip, apiAddMember: apiAddMember,
  apiUpdateMember: apiUpdateMember, apiRemoveMember: apiRemoveMember, apiSetMe: apiSetMe,
  apiSaveExpense: apiSaveExpense, apiDeleteExpense: apiDeleteExpense, apiRestoreExpense: apiRestoreExpense,
  apiAddSettlement: apiAddSettlement, apiDeleteSettlement: apiDeleteSettlement, apiSetBudget: apiSetBudget,
  apiListDeleted: apiListDeleted, apiAddCategory: apiAddCategory, apiRenameCategory: apiRenameCategory,
  apiDeleteCategory: apiDeleteCategory, apiUploadReceipt: apiUploadReceipt, apiDeleteReceipt: apiDeleteReceipt,
  apiShareText: apiShareText, apiExportCsv: apiExportCsv
};

export { API, TABLES, __run, buildTripBundle_, toMinor, fromMinor, convertToBase, respond_, findById_, str_, num_ };
