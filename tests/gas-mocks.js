// 用記憶體模擬 Apps Script 的試算表 API，讓 Db.js / Api.js 可以在本機真的跑起來測試。
var __uuidN = 0;

function FakeSheet(name, ss) {
  this.name = name; this.ss = ss; this.data = [];
}
FakeSheet.prototype.getName = function () { return this.name; };
FakeSheet.prototype.getLastRow = function () { return this.data.length; };
FakeSheet.prototype.getLastColumn = function () {
  var m = 0; this.data.forEach(function (r) { m = Math.max(m, r.length); }); return m;
};
FakeSheet.prototype.getMaxRows = function () { return Math.max(1, this.data.length); };
FakeSheet.prototype.appendRow = function (row) { this.data.push(row.slice()); return this; };
FakeSheet.prototype.setFrozenRows = function () { return this; };
FakeSheet.prototype.autoResizeColumn = function () { return this; };
FakeSheet.prototype.setColumnWidth = function () { return this; };
FakeSheet.prototype.deleteRow = function (rn) { this.data.splice(rn - 1, 1); return this; };
FakeSheet.prototype.getDataRange = function () {
  return this.getRange(1, 1, Math.max(1, this.data.length), Math.max(1, this.getLastColumn()));
};
FakeSheet.prototype._cell = function (r, c) {
  while (this.data.length < r) this.data.push([]);
  var row = this.data[r - 1];
  while (row.length < c) row.push('');
  return row;
};
FakeSheet.prototype.getRange = function (r, c, nr, nc) {
  var sh = this;
  nr = nr || 1; nc = nc || 1;
  return {
    getValues: function () {
      var out = [];
      for (var i = 0; i < nr; i++) {
        var row = sh.data[r - 1 + i] || [];
        var line = [];
        for (var j = 0; j < nc; j++) line.push(row[c - 1 + j] === undefined ? '' : row[c - 1 + j]);
        out.push(line);
      }
      return out;
    },
    getValue: function () { return this.getValues()[0][0]; },
    setValues: function (vals) {
      for (var i = 0; i < vals.length; i++) {
        var row = sh._cell(r + i, c + vals[i].length - 1);
        for (var j = 0; j < vals[i].length; j++) row[c - 1 + j] = vals[i][j];
      }
      return this;
    },
    setValue: function (v) { sh._cell(r, c)[c - 1] = v; return this; },
    setBackground: function () { return this; }, setFontColor: function () { return this; },
    setFontWeight: function () { return this; }, setFontSize: function () { return this; },
    setNumberFormat: function () { return this; }, setVerticalAlignment: function () { return this; }
  };
};

function FakeSS(name) { this.name = name; this.sheets = []; this.id = 'FAKE_SS'; }
FakeSS.prototype.getSheetByName = function (n) {
  for (var i = 0; i < this.sheets.length; i++) if (this.sheets[i].name === n) return this.sheets[i];
  return null;
};
FakeSS.prototype.insertSheet = function (n) { var s = new FakeSheet(n, this); this.sheets.push(s); return s; };
FakeSS.prototype.getSheets = function () { return this.sheets; };
FakeSS.prototype.deleteSheet = function (s) {
  var i = this.sheets.indexOf(s); if (i >= 0) this.sheets.splice(i, 1);
};
FakeSS.prototype.getId = function () { return this.id; };
FakeSS.prototype.getUrl = function () { return 'https://fake/' + this.id; };

var __FAKE_SS = new FakeSS('旅遊分帳資料庫');
var __PROPS = { SPREADSHEET_ID: 'FAKE_SS', TIMEZONE: 'Asia/Taipei' };
var __ACTIVE_EMAIL = '';

var SpreadsheetApp = {
  openById: function () { return __FAKE_SS; },
  getActiveSpreadsheet: function () { return __FAKE_SS; },
  create: function (n) { return new FakeSS(n); },
  flush: function () {}
};
var PropertiesService = {
  getScriptProperties: function () {
    return {
      getProperty: function (k) { return __PROPS[k] === undefined ? null : __PROPS[k]; },
      setProperty: function (k, v) { __PROPS[k] = v; }
    };
  }
};
var __CACHE = {};
var CacheService = {
  getScriptCache: function () {
    return {
      get: function (k) { return __CACHE[k] === undefined ? null : __CACHE[k]; },
      put: function (k, v) { __CACHE[k] = String(v); },
      remove: function (k) { delete __CACHE[k]; }
    };
  }
};
var LockService = {
  getScriptLock: function () { return { tryLock: function () { return true; }, releaseLock: function () {} }; }
};
var Utilities = {
  getUuid: function () { return 'id-' + (++__uuidN); },
  formatDate: function (d, tz, f) {
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
};
var Session = { getActiveUser: function () { return { getEmail: function () { return __ACTIVE_EMAIL; } }; } };
var Logger = { log: function () {} };
var console = { error: function () {}, log: function () {} };

// ---- Drive / Blob 的最小模擬，供收據上傳測試使用 ----
var __DRIVE = {};   // fileId -> { name, mime, bytes, trashed, sharing }
var __FOLDERS = {};
var __fileN = 0;

function __fakeFile(id) {
  return {
    getId: function () { return id; },
    getName: function () { return __DRIVE[id].name; },
    setSharing: function (a, p) { __DRIVE[id].sharing = String(a) + '/' + String(p); return this; },
    setTrashed: function (t) { __DRIVE[id].trashed = !!t; return this; },
    getDateCreated: function () { return new Date(); },
    addViewer: function () { return this; }
  };
}
var DriveApp = {
  Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
  Permission: { VIEW: 'VIEW' },
  getFoldersByName: function (n) {
    var f = __FOLDERS[n];
    var used = false;
    return { hasNext: function () { return !!f && !used; }, next: function () { used = true; return f; } };
  },
  createFolder: function (n) {
    __FOLDERS[n] = {
      getName: function () { return n; },
      createFile: function (blob) {
        var id = 'file-' + (++__fileN);
        __DRIVE[id] = { name: blob.name, mime: blob.mime, bytes: blob.bytes, trashed: false, sharing: '' };
        return __fakeFile(id);
      },
      getFiles: function () { return { hasNext: function () { return false; } }; },
      addFile: function () {}, removeFile: function () {}
    };
    return __FOLDERS[n];
  },
  getFileById: function (id) {
    if (!__DRIVE[id]) throw new Error('no file ' + id);
    return __fakeFile(id);
  },
  getRootFolder: function () { return { removeFile: function () {} }; }
};
Utilities.base64Decode = function (s) {
  var out = [];
  var n = Math.floor(String(s).length * 3 / 4);
  for (var i = 0; i < n; i++) out.push(0);
  return out;
};
Utilities.newBlob = function (bytes, mime, name) { return { bytes: bytes, mime: mime, name: name }; };
