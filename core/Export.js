/**
 * Export.js — 匯出 Excel
 *
 * 產出四個工作表：帳務明細 / 分類統計（含圓餅圖）/ 每人分攤 / 結算建議。
 * 做法是先在 Drive 建立一份試算表並排版，再回傳它的 xlsx 匯出連結，
 * 瀏覽器點下去就直接下載 .xlsx。
 */

var EXPORT_FOLDER_NAME = '旅遊分帳匯出';
var EXPORT_KEEP_DAYS = 7;

var HEADER_BG = '#1f3864';
var HEADER_FG = '#ffffff';
var BAND_BG   = '#f2f5fa';

function apiExportXlsx(tripId, claimedMemberId) {
  return respond_(function () {
    var b = buildTripBundle_(tripId, claimedMemberId);
    var folder = getExportFolder_();
    cleanOldExports_(folder);

    var stamp = Utilities.formatDate(new Date(), tripTimeZone_(), 'yyyyMMdd-HHmm');
    var title = b.trip.name + '_分帳報表_' + stamp;

    var ss = SpreadsheetApp.create(title);
    var file = DriveApp.getFileById(ss.getId());
    folder.addFile(file);
    try { DriveApp.getRootFolder().removeFile(file); } catch (e) {}

    buildDetailSheet_(ss, b);
    buildCategorySheet_(ss, b);
    buildPerPersonSheet_(ss, b);
    buildSettlementSheet_(ss, b);

    var first = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
    if (first) ss.deleteSheet(first);
    SpreadsheetApp.flush();

    // 只分享給提出匯出的人，不做公開連結
    var email = currentUserEmail_();
    if (email) {
      try { file.addViewer(email); } catch (e) {}
    } else {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }

    return {
      fileName: title + '.xlsx',
      downloadUrl: 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx',
      viewUrl: ss.getUrl()
    };
  });
}

function getExportFolder_() {
  var it = DriveApp.getFoldersByName(EXPORT_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(EXPORT_FOLDER_NAME);
}

function cleanOldExports_(folder) {
  var cutoff = new Date().getTime() - EXPORT_KEEP_DAYS * 86400000;
  var it = folder.getFiles();
  var n = 0;
  while (it.hasNext() && n < 100) {
    var f = it.next();
    n++;
    if (f.getDateCreated().getTime() < cutoff) {
      try { f.setTrashed(true); } catch (e) {}
    }
  }
}

function memberNameMap_(b) {
  var map = {};
  b.members.forEach(function (m) { map[m.id] = m.name; });
  return map;
}

function styleHeader_(sh, cols) {
  var r = sh.getRange(1, 1, 1, cols);
  r.setBackground(HEADER_BG).setFontColor(HEADER_FG).setFontWeight('bold');
  sh.setFrozenRows(1);
}

function autoSize_(sh, cols) {
  for (var c = 1; c <= cols; c++) sh.autoResizeColumn(c);
}

// ---------- 1. 帳務明細 ----------

function buildDetailSheet_(ss, b) {
  var sh = ss.insertSheet('帳務明細');
  var names = memberNameMap_(b);
  var head = ['日期', '項目', '分類', '行前預付', '幣別', '原幣金額', '匯率', '台幣金額',
              '付款人', '分帳方式', '分攤者', '備註', '收據'];
  var rows = [head];

  b.expenses.slice().reverse().forEach(function (e) {
    var who = e.splits.map(function (s) {
      return names[s.memberId] + ' ' + fromMinor(s.shareMinor, BASE_CURRENCY);
    }).join('、');
    rows.push([
      e.date, e.item, e.category || '未分類', e.prepaid ? '是' : '', e.currency,
      minorToNumber(e.amountMinor, e.currency),
      e.currency === BASE_CURRENCY ? '' : e.rateUsed,
      minorToNumber(e.amountBaseMinor, BASE_CURRENCY),
      names[e.payerMemberId] || '(已移除)',
      splitMethodLabel_(e.splitMethod), who, e.note,
      e.receiptUrl ? '=HYPERLINK("' + e.receiptUrl + '","檢視")' : ''
    ]);
  });

  if (rows.length === 1) {
    rows.push(['(這趟旅程還沒有任何帳目)'].concat(head.slice(1).map(function () { return ''; })));
  }
  sh.getRange(1, 1, rows.length, head.length).setValues(rows);
  styleHeader_(sh, head.length);

  var n = rows.length - 1;
  if (n > 0) {
    sh.getRange(2, 6, n, 1).setNumberFormat('#,##0.00');   // 原幣金額
    sh.getRange(2, 7, n, 1).setNumberFormat('0.0000');     // 匯率
    sh.getRange(2, 8, n, 1).setNumberFormat('#,##0');      // 台幣金額
    var totalRow = ['合計'].concat(head.slice(1).map(function () { return ''; }));
    totalRow[7] = '=SUM(H2:H' + rows.length + ')';
    var total = sh.getRange(rows.length + 1, 1, 1, head.length);
    total.setValues([totalRow]);
    total.setFontWeight('bold').setBackground(BAND_BG);
    sh.getRange(rows.length + 1, 8).setNumberFormat('#,##0');
  }
  sh.getRange(1, 1, sh.getMaxRows(), head.length).setVerticalAlignment('middle');
  autoSize_(sh, head.length);
  sh.setColumnWidth(2, 180);
  sh.setColumnWidth(11, 260);
}

function splitMethodLabel_(m) {
  if (m === SPLIT_EQUAL) return '平分';
  if (m === SPLIT_FULL) return '指定一人全額';
  if (m === SPLIT_SHARES) return '依份數';
  if (m === SPLIT_EXACT) return '自訂金額';
  return m || '';
}

// ---------- 2. 分類統計（含圓餅圖）----------

function buildCategorySheet_(ss, b) {
  var sh = ss.insertSheet('分類統計');
  var byCat = {};
  var total = 0;
  b.expenses.forEach(function (e) {
    var c = e.category || '未分類';
    byCat[c] = (byCat[c] || 0) + e.amountBaseMinor;
    total += e.amountBaseMinor;
  });

  var cats = Object.keys(byCat).sort(function (a, c) { return byCat[c] - byCat[a]; });
  var budgetByCat = {};
  b.budgets.forEach(function (x) { budgetByCat[x.category] = x.amountBaseMinor; });

  var head = ['分類', '金額 (TWD)', '佔比', '筆數', '預算', '預算餘額'];
  var rows = [head];
  cats.forEach(function (c) {
    var count = b.expenses.filter(function (e) { return (e.category || '未分類') === c; }).length;
    var bud = budgetByCat[c];
    rows.push([
      c,
      minorToNumber(byCat[c], BASE_CURRENCY),
      total === 0 ? 0 : byCat[c] / total,
      count,
      bud === undefined ? '' : minorToNumber(bud, BASE_CURRENCY),
      bud === undefined ? '' : minorToNumber(bud - byCat[c], BASE_CURRENCY)
    ]);
  });
  if (cats.length === 0) rows.push(['(沒有資料)', 0, 0, 0, '', '']);

  sh.getRange(1, 1, rows.length, head.length).setValues(rows);
  styleHeader_(sh, head.length);

  var n = rows.length - 1;
  sh.getRange(2, 2, n, 1).setNumberFormat('#,##0');
  sh.getRange(2, 3, n, 1).setNumberFormat('0.0%');
  sh.getRange(2, 5, n, 2).setNumberFormat('#,##0');

  var totalRow = rows.length + 1;
  sh.getRange(totalRow, 1, 1, head.length)
    .setValues([['總計', minorToNumber(total, BASE_CURRENCY), 1, b.expenses.length, '', '']])
    .setFontWeight('bold').setBackground(BAND_BG);
  sh.getRange(totalRow, 2).setNumberFormat('#,##0');
  sh.getRange(totalRow, 3).setNumberFormat('0.0%');

  if (cats.length > 0) {
    var chart = sh.newChart()
      .setChartType(Charts.ChartType.PIE)
      .addRange(sh.getRange(1, 1, rows.length, 2))
      .setPosition(2, head.length + 2, 0, 0)
      .setOption('title', b.trip.name + ' 花費分類分布')
      .setOption('pieSliceText', 'percentage')
      .setOption('legend', { position: 'right' })
      .setOption('width', 520)
      .setOption('height', 340)
      .build();
    sh.insertChart(chart);

    var bar = sh.newChart()
      .setChartType(Charts.ChartType.COLUMN)
      .addRange(sh.getRange(1, 1, rows.length, 2))
      .setPosition(20, head.length + 2, 0, 0)
      .setOption('title', '各分類金額 (TWD)')
      .setOption('legend', { position: 'none' })
      .setOption('width', 520)
      .setOption('height', 300)
      .build();
    sh.insertChart(bar);
  }
  autoSize_(sh, head.length);
}

// ---------- 3. 每人分攤 ----------

function buildPerPersonSheet_(ss, b) {
  var sh = ss.insertSheet('每人分攤');
  var members = b.members;
  var names = memberNameMap_(b);

  var head = ['日期', '項目', '付款人', '台幣金額'].concat(members.map(function (m) { return m.name; }));
  var rows = [head];

  b.expenses.slice().reverse().forEach(function (e) {
    var byMember = {};
    e.splits.forEach(function (s) { byMember[s.memberId] = s.shareMinor; });
    rows.push([e.date, e.item, names[e.payerMemberId] || '(已移除)',
               minorToNumber(e.amountBaseMinor, BASE_CURRENCY)]
      .concat(members.map(function (m) {
        return byMember[m.id] === undefined ? '' : minorToNumber(byMember[m.id], BASE_CURRENCY);
      })));
  });
  if (rows.length === 1) rows.push(['(沒有資料)', '', '', ''].concat(members.map(function () { return ''; })));

  sh.getRange(1, 1, rows.length, head.length).setValues(rows);
  styleHeader_(sh, head.length);
  sh.getRange(2, 4, rows.length - 1, head.length - 3).setNumberFormat('#,##0');

  // 下方彙總區
  var start = rows.length + 3;
  sh.getRange(start - 1, 1).setValue('每人結算彙總').setFontWeight('bold').setFontSize(12);
  var sumHead = ['成員', '墊付 (TWD)', '應付 (TWD)', '已還款 (TWD)', '淨額 (正=該收錢)'];
  var sumRows = [sumHead];
  b.balances.forEach(function (x) {
    sumRows.push([x.name,
      minorToNumber(x.paidMinor, BASE_CURRENCY),
      minorToNumber(x.owedMinor, BASE_CURRENCY),
      minorToNumber(x.settledMinor || 0, BASE_CURRENCY),
      minorToNumber(x.netMinor, BASE_CURRENCY)]);
  });
  sh.getRange(start, 1, sumRows.length, sumHead.length).setValues(sumRows);
  sh.getRange(start, 1, 1, sumHead.length)
    .setBackground(HEADER_BG).setFontColor(HEADER_FG).setFontWeight('bold');
  sh.getRange(start + 1, 2, sumRows.length - 1, 4).setNumberFormat('#,##0;[RED]-#,##0');
  autoSize_(sh, head.length);
  sh.setColumnWidth(2, 180);
}

// ---------- 4. 結算建議 ----------

function buildSettlementSheet_(ss, b) {
  var sh = ss.insertSheet('結算建議');
  sh.getRange(1, 1).setValue('把下面幾筆轉完，這趟旅行就結清了')
    .setFontWeight('bold').setFontSize(13);

  var head = ['誰付', '付給誰', '金額 (TWD)'];
  var rows = [head];
  b.transfers.forEach(function (t) {
    rows.push([t.fromName, t.toName, minorToNumber(t.amountMinor, BASE_CURRENCY)]);
  });
  if (b.transfers.length === 0) rows.push(['已經全部結清，不用再轉帳', '', '']);

  sh.getRange(3, 1, rows.length, head.length).setValues(rows);
  sh.getRange(3, 1, 1, head.length)
    .setBackground(HEADER_BG).setFontColor(HEADER_FG).setFontWeight('bold');
  if (b.transfers.length) {
    sh.getRange(4, 3, b.transfers.length, 1).setNumberFormat('#,##0');
  }

  if (b.settlements.length) {
    var names = memberNameMap_(b);
    var start = 3 + rows.length + 2;
    sh.getRange(start - 1, 1).setValue('已還款紀錄').setFontWeight('bold');
    var sRows = [['日期', '誰付', '付給誰', '金額 (TWD)', '備註']];
    b.settlements.forEach(function (s) {
      sRows.push([s.date, names[s.fromMemberId] || '', names[s.toMemberId] || '',
                  minorToNumber(s.amountMinor, BASE_CURRENCY), s.note]);
    });
    sh.getRange(start, 1, sRows.length, 5).setValues(sRows);
    sh.getRange(start, 1, 1, 5).setBackground(BAND_BG).setFontWeight('bold');
    sh.getRange(start + 1, 4, sRows.length - 1, 1).setNumberFormat('#,##0');
  }
  autoSize_(sh, 5);
}
