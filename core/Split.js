/**
 * Split.js — 分帳引擎（純函式，不碰試算表，可單獨測試）
 *
 * 所有分攤都以「台幣整數元」計算並儲存，保證：
 *     sum(每個人的分攤) === 這筆帳的台幣總額
 * 任何情況下都精確相等，包含除不盡與退款（負數）。
 */

var SPLIT_EQUAL  = 'EQUAL';   // 參與者平分（可只勾其中幾個人）
var SPLIT_FULL   = 'FULL';    // 指定某一個人全額負擔
var SPLIT_SHARES = 'SHARES';  // 依份數/比例（例：大人 2 份、小孩 1 份）
var SPLIT_EXACT  = 'EXACT';   // 自訂每個人各自的金額

/**
 * 依權重把一筆整數金額拆成整數，總和精確等於 total。
 * 使用最大餘額法(largest remainder)；餘數的分配順序是確定性的：
 *   1. 小數部分大的人優先
 *   2. 平手時付款人優先（他已經先墊錢了，多吃 1 元）
 *   3. 再平手時依 memberId 字典序
 *
 * @param {number} total   整數（可為負，代表退款）
 * @param {Array}  items   [{memberId, weight}]
 * @param {string} payerId 付款人 memberId，用於平手時的排序
 * @return {Array} [{memberId, shareMinor}]
 */
function distributeByWeight(total, items, payerId) {
  if (!items || items.length === 0) throw new Error('至少要有一位分攤者');
  var totalWeight = 0;
  for (var i = 0; i < items.length; i++) {
    var w = Number(items[i].weight);
    if (!isFinite(w) || w < 0) throw new Error('份數必須是 0 或正數');
    totalWeight += w;
  }
  if (totalWeight <= 0) throw new Error('份數總和必須大於 0');

  var rows = items.map(function (it) {
    var exact = total * Number(it.weight) / totalWeight;
    var base = Math.floor(exact);
    return { memberId: it.memberId, base: base, frac: exact - base };
  });

  var assigned = rows.reduce(function (s, r) { return s + r.base; }, 0);
  var remainder = total - assigned; // 恆為 0..items.length-1 之間的整數

  var order = rows.slice().sort(function (a, b) {
    if (b.frac !== a.frac) return b.frac - a.frac;
    if (a.memberId === payerId) return -1;
    if (b.memberId === payerId) return 1;
    return String(a.memberId) < String(b.memberId) ? -1 : 1;
  });
  for (var k = 0; k < remainder; k++) {
    order[k % order.length].base += 1;
  }

  return rows.map(function (r) { return { memberId: r.memberId, shareMinor: r.base }; });
}

/**
 * 計算一筆支出的分攤明細。
 *
 * @param {Object} o
 *   o.amountBaseMinor {number} 這筆帳換算成台幣後的整數元（可為負＝退款）
 *   o.method          {string} SPLIT_* 其中之一
 *   o.payerMemberId   {string}
 *   o.participants    {Array<string>} 參與分攤的 memberId（EQUAL 用）
 *   o.shares          {Array<{memberId, weight}>} （SHARES 用）
 *   o.exact           {Array<{memberId, shareMinor}>} 台幣整數元 （EXACT 用）
 *   o.targetMemberId  {string} （FULL 用）
 * @return {Array} [{memberId, shareMinor}]
 */
function computeSplits(o) {
  var total = Math.round(Number(o.amountBaseMinor));
  if (!isFinite(total)) throw new Error('金額不正確');

  switch (o.method) {
    case SPLIT_FULL: {
      if (!o.targetMemberId) throw new Error('請選擇這筆消費屬於誰');
      return [{ memberId: o.targetMemberId, shareMinor: total }];
    }

    case SPLIT_EQUAL: {
      var ps = uniqueIds(o.participants);
      if (ps.length === 0) throw new Error('請至少勾選一位分攤者');
      return distributeByWeight(total, ps.map(function (id) {
        return { memberId: id, weight: 1 };
      }), o.payerMemberId);
    }

    case SPLIT_SHARES: {
      var rows = (o.shares || []).filter(function (s) { return Number(s.weight) > 0; });
      if (rows.length === 0) throw new Error('請至少給一位分攤者份數');
      assertNoDupes(rows.map(function (r) { return r.memberId; }));
      return distributeByWeight(total, rows, o.payerMemberId);
    }

    case SPLIT_EXACT: {
      var ex = (o.exact || []).filter(function (e) { return Number(e.shareMinor) !== 0; });
      if (ex.length === 0) throw new Error('請至少填一位分攤者的金額');
      assertNoDupes(ex.map(function (e) { return e.memberId; }));
      var sum = ex.reduce(function (s, e) { return s + Math.round(Number(e.shareMinor)); }, 0);
      if (sum !== total) {
        throw new Error('自訂金額加總是 ' + sum + '，與這筆帳的台幣總額 ' + total + ' 不符（差 ' + (total - sum) + '）');
      }
      return ex.map(function (e) {
        return { memberId: e.memberId, shareMinor: Math.round(Number(e.shareMinor)) };
      });
    }

    default:
      throw new Error('未知的分帳方式：' + o.method);
  }
}

/** 驗證分攤結果的總和等於原始金額，寫入資料庫前一定要呼叫 */
function assertSplitsBalance(splits, amountBaseMinor) {
  var sum = splits.reduce(function (s, x) { return s + Math.round(x.shareMinor); }, 0);
  var total = Math.round(amountBaseMinor);
  if (sum !== total) {
    throw new Error('分帳計算錯誤：分攤總和 ' + sum + ' ≠ 總額 ' + total);
  }
  return true;
}

function uniqueIds(arr) {
  var seen = {}, out = [];
  (arr || []).forEach(function (id) {
    if (id === null || id === undefined || id === '') return;
    if (seen[id]) return;
    seen[id] = true;
    out.push(id);
  });
  return out;
}

function assertNoDupes(ids) {
  var seen = {};
  ids.forEach(function (id) {
    if (seen[id]) throw new Error('同一位成員重複出現：' + id);
    seen[id] = true;
  });
}

if (typeof module !== 'undefined') {
  module.exports = {
    computeSplits: computeSplits, distributeByWeight: distributeByWeight,
    assertSplitsBalance: assertSplitsBalance,
    SPLIT_EQUAL: SPLIT_EQUAL, SPLIT_FULL: SPLIT_FULL,
    SPLIT_SHARES: SPLIT_SHARES, SPLIT_EXACT: SPLIT_EXACT
  };
}
