/**
 * Settle.js — 結算（純函式）
 *
 * 因為分攤是整數且 sum(splits) === amount_base，所以
 * sum(所有人的淨額) 必然精確等於 0，不會有一元對不起來的情況。
 */

/**
 * @param {Array} members  [{id, name}]
 * @param {Array} expenses [{id, payerMemberId, amountBaseMinor}]
 * @param {Array} splits   [{expenseId, memberId, shareMinor}]
 * @param {Array} settlements [{fromMemberId, toMemberId, amountMinor}] 已經實際還過的款（可省略）
 * @return {Array} [{memberId, name, paidMinor, owedMinor, settledMinor, netMinor}] 依淨額由大到小
 */
function computeBalances(members, expenses, splits, settlements) {
  var paid = {}, owed = {};
  members.forEach(function (m) { paid[m.id] = 0; owed[m.id] = 0; });

  expenses.forEach(function (e) {
    if (paid[e.payerMemberId] === undefined) paid[e.payerMemberId] = 0;
    paid[e.payerMemberId] += Math.round(e.amountBaseMinor);
  });
  splits.forEach(function (s) {
    if (owed[s.memberId] === undefined) owed[s.memberId] = 0;
    owed[s.memberId] += Math.round(s.shareMinor);
  });

  // 已還款：A 還錢給 B，等於 A 多付了、B 少被欠
  var settled = {};
  members.forEach(function (m) { settled[m.id] = 0; });
  (settlements || []).forEach(function (s) {
    var amt = Math.round(s.amountMinor);
    if (settled[s.fromMemberId] === undefined) settled[s.fromMemberId] = 0;
    if (settled[s.toMemberId] === undefined) settled[s.toMemberId] = 0;
    settled[s.fromMemberId] += amt;
    settled[s.toMemberId] -= amt;
  });

  var rows = members.map(function (m) {
    return {
      memberId: m.id,
      name: m.name,
      paidMinor: paid[m.id] || 0,
      owedMinor: owed[m.id] || 0,
      settledMinor: settled[m.id] || 0,
      netMinor: (paid[m.id] || 0) - (owed[m.id] || 0) + (settled[m.id] || 0)
    };
  });
  rows.sort(function (a, b) { return b.netMinor - a.netMinor; });
  return rows;
}

/**
 * 產生轉帳建議：每次讓「欠最多的人」還給「被欠最多的人」。
 * 轉帳筆數最多 n-1 筆，實務上已經是很好的結果
 * （要保證理論最小筆數是 NP-hard，這裡不追求）。
 *
 * @param {Array} balances computeBalances() 的輸出
 * @return {Array} [{fromMemberId, fromName, toMemberId, toName, amountMinor}]
 */
function suggestTransfers(balances) {
  var creditors = [], debtors = [];
  balances.forEach(function (b) {
    if (b.netMinor > 0) creditors.push({ id: b.memberId, name: b.name, amt: b.netMinor });
    else if (b.netMinor < 0) debtors.push({ id: b.memberId, name: b.name, amt: -b.netMinor });
  });
  creditors.sort(function (a, b) { return b.amt - a.amt; });
  debtors.sort(function (a, b) { return b.amt - a.amt; });

  var out = [], i = 0, j = 0, guard = 0;
  while (i < creditors.length && j < debtors.length) {
    if (++guard > 10000) throw new Error('結算計算異常');
    var c = creditors[i], d = debtors[j];
    var amt = Math.min(c.amt, d.amt);
    if (amt > 0) {
      out.push({
        fromMemberId: d.id, fromName: d.name,
        toMemberId: c.id, toName: c.name,
        amountMinor: amt
      });
    }
    c.amt -= amt;
    d.amt -= amt;
    if (c.amt === 0) i++;
    if (d.amt === 0) j++;
  }
  return out;
}

/** 從某個人的視角看：他要付給誰、誰要付給他 */
function transfersForMember(transfers, memberId) {
  return {
    iOwe: transfers.filter(function (t) { return t.fromMemberId === memberId; }),
    owedToMe: transfers.filter(function (t) { return t.toMemberId === memberId; })
  };
}

if (typeof module !== 'undefined') {
  module.exports = {
    computeBalances: computeBalances,
    suggestTransfers: suggestTransfers,
    transfersForMember: transfersForMember
  };
}
