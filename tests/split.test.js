// ---------- Money ----------
test('台幣沒有小數位', function () { eq(currencyDecimals('TWD'), 0); });
test('澳幣有兩位小數', function () { eq(currencyDecimals('AUD'), 2); });
test('日圓沒有小數位', function () { eq(currencyDecimals('JPY'), 0); });

test('解析台幣整數', function () { eq(toMinor('1500', 'TWD'), 1500); });
test('解析含千分位與空白', function () { eq(toMinor(' 1,234 ', 'TWD'), 1234); });
test('解析澳幣兩位小數', function () { eq(toMinor('12.34', 'AUD'), 1234); });
test('澳幣多餘小數位四捨五入', function () { eq(toMinor('12.345', 'AUD'), 1235); });
test('台幣小數四捨五入到元', function () { eq(toMinor('99.6', 'TWD'), 100); });
test('負數（退款）', function () { eq(toMinor('-500', 'TWD'), -500); });
test('空字串會擋下來', function () { throws(function () { toMinor('', 'TWD'); }); });
test('亂打文字會擋下來', function () { throws(function () { toMinor('abc', 'TWD'); }); });

test('顯示台幣帶千分位', function () { eq(fromMinor(1234567, 'TWD'), '1,234,567'); });
test('顯示澳幣兩位小數', function () { eq(fromMinor(1234, 'AUD'), '12.34'); });
test('顯示負數', function () { eq(fromMinor(-500, 'TWD'), '-500'); });

test('澳幣換台幣', function () {
  // AUD 12.34 * 20.45 = 252.353 -> 252 元
  eq(convertToBase(1234, 'AUD', 20.45), 252);
});
test('台幣不換算', function () { eq(convertToBase(1500, 'TWD', 20.45), 1500); });
test('退款換算也對稱', function () { eq(convertToBase(-1234, 'AUD', 20.45), -252); });
test('匯率為 0 會擋下來', function () { throws(function () { convertToBase(100, 'AUD', 0); }); });

// ---------- 平分 ----------
test('平分除得盡', function () {
  var r = computeSplits({ amountBaseMinor: 900, method: SPLIT_EQUAL,
                          participants: ['a', 'b', 'c'], payerMemberId: 'a' });
  eq(r, [{memberId:'a',shareMinor:300},{memberId:'b',shareMinor:300},{memberId:'c',shareMinor:300}]);
});

test('平分除不盡：總和仍精確等於 100，餘數給付款人', function () {
  var r = computeSplits({ amountBaseMinor: 100, method: SPLIT_EQUAL,
                          participants: ['a', 'b', 'c'], payerMemberId: 'a' });
  eq(r.reduce(function (s, x) { return s + x.shareMinor; }, 0), 100);
  eq(r, [{memberId:'a',shareMinor:34},{memberId:'b',shareMinor:33},{memberId:'c',shareMinor:33}]);
});

test('平分只勾選部分參與者', function () {
  var r = computeSplits({ amountBaseMinor: 600, method: SPLIT_EQUAL,
                          participants: ['b', 'd'], payerMemberId: 'a' });
  eq(r, [{memberId:'b',shareMinor:300},{memberId:'d',shareMinor:300}]);
});

test('平分只有一個人', function () {
  var r = computeSplits({ amountBaseMinor: 777, method: SPLIT_EQUAL,
                          participants: ['a'], payerMemberId: 'a' });
  eq(r, [{memberId:'a',shareMinor:777}]);
});

test('參與者重複會自動去重', function () {
  var r = computeSplits({ amountBaseMinor: 100, method: SPLIT_EQUAL,
                          participants: ['a', 'a', 'b'], payerMemberId: 'a' });
  eq(r.length, 2);
  eq(r.reduce(function (s, x) { return s + x.shareMinor; }, 0), 100);
});

test('沒有勾任何人會擋下來', function () {
  throws(function () {
    computeSplits({ amountBaseMinor: 100, method: SPLIT_EQUAL, participants: [], payerMemberId: 'a' });
  });
});

test('退款平分：總和精確等於負數', function () {
  var r = computeSplits({ amountBaseMinor: -100, method: SPLIT_EQUAL,
                          participants: ['a', 'b', 'c'], payerMemberId: 'a' });
  eq(r.reduce(function (s, x) { return s + x.shareMinor; }, 0), -100);
  eq(r, [{memberId:'a',shareMinor:-33},{memberId:'b',shareMinor:-33},{memberId:'c',shareMinor:-34}]);
});

test('大金額多人平分不會有浮點誤差', function () {
  var ps = [];
  for (var i = 0; i < 7; i++) ps.push('m' + i);
  var r = computeSplits({ amountBaseMinor: 1234567, method: SPLIT_EQUAL,
                          participants: ps, payerMemberId: 'm0' });
  eq(r.reduce(function (s, x) { return s + x.shareMinor; }, 0), 1234567);
});

// ---------- 指定某人全額 ----------
test('指定某人全額', function () {
  var r = computeSplits({ amountBaseMinor: 1200, method: SPLIT_FULL,
                          targetMemberId: 'b', payerMemberId: 'a' });
  eq(r, [{memberId:'b',shareMinor:1200}]);
});
test('沒指定對象會擋下來', function () {
  throws(function () { computeSplits({ amountBaseMinor: 100, method: SPLIT_FULL, payerMemberId: 'a' }); });
});

// ---------- 依份數 ----------
test('份數 2:1:1', function () {
  var r = computeSplits({ amountBaseMinor: 100, method: SPLIT_SHARES, payerMemberId: 'a',
    shares: [{memberId:'a',weight:2},{memberId:'b',weight:1},{memberId:'c',weight:1}] });
  eq(r, [{memberId:'a',shareMinor:50},{memberId:'b',shareMinor:25},{memberId:'c',shareMinor:25}]);
});
test('份數除不盡時總和仍精確', function () {
  var r = computeSplits({ amountBaseMinor: 101, method: SPLIT_SHARES, payerMemberId: 'a',
    shares: [{memberId:'a',weight:2},{memberId:'b',weight:1},{memberId:'c',weight:1}] });
  eq(r.reduce(function (s, x) { return s + x.shareMinor; }, 0), 101);
  eq(r, [{memberId:'a',shareMinor:51},{memberId:'b',shareMinor:25},{memberId:'c',shareMinor:25}]);
});
test('份數為 0 的人不列入', function () {
  var r = computeSplits({ amountBaseMinor: 100, method: SPLIT_SHARES, payerMemberId: 'a',
    shares: [{memberId:'a',weight:1},{memberId:'b',weight:0},{memberId:'c',weight:1}] });
  eq(r.length, 2);
});

// ---------- 自訂金額 ----------
test('自訂金額加總正確', function () {
  var r = computeSplits({ amountBaseMinor: 1000, method: SPLIT_EXACT, payerMemberId: 'a',
    exact: [{memberId:'a',shareMinor:700},{memberId:'b',shareMinor:300}] });
  eq(r.reduce(function (s, x) { return s + x.shareMinor; }, 0), 1000);
});
test('自訂金額加總不符會擋下來並說明差額', function () {
  throws(function () {
    computeSplits({ amountBaseMinor: 1000, method: SPLIT_EXACT, payerMemberId: 'a',
      exact: [{memberId:'a',shareMinor:700},{memberId:'b',shareMinor:200}] });
  });
});

test('未知分帳方式會擋下來', function () {
  throws(function () { computeSplits({ amountBaseMinor: 100, method: 'XXX' }); });
});

test('assertSplitsBalance 抓得出不平衡', function () {
  throws(function () { assertSplitsBalance([{memberId:'a',shareMinor:99}], 100); });
  ok(assertSplitsBalance([{memberId:'a',shareMinor:100}], 100));
});

// ---------- 結算 ----------
var M = [{id:'a',name:'安妮亞'},{id:'b',name:'海星'},{id:'c',name:'阿明'}];

test('三人結算：淨額總和為 0', function () {
  var exp = [
    { id:'e1', payerMemberId:'a', amountBaseMinor: 3000 },
    { id:'e2', payerMemberId:'b', amountBaseMinor: 1200 }
  ];
  var sp = []
    .concat(computeSplits({amountBaseMinor:3000, method:SPLIT_EQUAL, participants:['a','b','c'], payerMemberId:'a'})
      .map(function(s){ s.expenseId='e1'; return s; }))
    .concat(computeSplits({amountBaseMinor:1200, method:SPLIT_EQUAL, participants:['a','b','c'], payerMemberId:'b'})
      .map(function(s){ s.expenseId='e2'; return s; }));
  var bal = computeBalances(M, exp, sp);
  eq(bal.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
  var byId = {}; bal.forEach(function (b) { byId[b.memberId] = b.netMinor; });
  eq(byId.a, 3000 - 1400);   // 墊 3000，自己該付 1000+400
  eq(byId.b, 1200 - 1400);
  eq(byId.c, 0 - 1400);
});

test('轉帳建議：金額與方向正確，筆數不超過 n-1', function () {
  var bal = [
    { memberId:'a', name:'安妮亞', netMinor: 1600 },
    { memberId:'b', name:'海星',   netMinor: -200 },
    { memberId:'c', name:'阿明',   netMinor: -1400 }
  ];
  var t = suggestTransfers(bal);
  ok(t.length <= M.length - 1, '轉帳筆數應 <= 2，實際 ' + t.length);
  eq(t.reduce(function (s, x) { return s + x.amountMinor; }, 0), 1600);
  t.forEach(function (x) { ok(x.amountMinor > 0, '轉帳金額必須為正'); });
  eq(t[0], { fromMemberId:'c', fromName:'阿明', toMemberId:'a', toName:'安妮亞', amountMinor:1400 });
});

test('全部人都打平時沒有轉帳建議', function () {
  eq(suggestTransfers([{memberId:'a',name:'A',netMinor:0},{memberId:'b',name:'B',netMinor:0}]), []);
});

test('退款會正確反映在結算上', function () {
  var exp = [
    { id:'e1', payerMemberId:'a', amountBaseMinor: 3000 },
    { id:'e2', payerMemberId:'a', amountBaseMinor: -600 }   // 退房退款，退回給 a
  ];
  var sp = []
    .concat(computeSplits({amountBaseMinor:3000, method:SPLIT_EQUAL, participants:['a','b','c'], payerMemberId:'a'}))
    .concat(computeSplits({amountBaseMinor:-600, method:SPLIT_EQUAL, participants:['a','b','c'], payerMemberId:'a'}));
  var bal = computeBalances(M, exp, sp);
  eq(bal.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
  var byId = {}; bal.forEach(function (b) { byId[b.memberId] = b.netMinor; });
  eq(byId.a, 2400 - 800);
  eq(byId.b, -800);
  eq(byId.c, -800);
});

test('我的視角：分得出我欠誰、誰欠我', function () {
  var t = suggestTransfers([
    { memberId:'a', name:'安妮亞', netMinor: 1000 },
    { memberId:'b', name:'海星',   netMinor: -1000 }
  ]);
  var v = transfersForMember(t, 'b');
  eq(v.iOwe.length, 1);
  eq(v.owedToMe.length, 0);
  eq(v.iOwe[0].amountMinor, 1000);
});

// ---------- 端到端：任意隨機資料，帳一定要平 ----------
test('隨機 200 筆帳，結算永遠精確平衡', function () {
  var members = [];
  for (var i = 0; i < 5; i++) members.push({ id: 'm' + i, name: 'M' + i });
  var expenses = [], splits = [], seed = 42;
  function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }

  for (var n = 0; n < 200; n++) {
    var payer = members[Math.floor(rnd() * members.length)].id;
    var amt = Math.round((rnd() - 0.15) * 20000); // 有機會是負數（退款）
    if (amt === 0) amt = 137;
    var ps = members.filter(function () { return rnd() > 0.3; }).map(function (m) { return m.id; });
    if (ps.length === 0) ps = [payer];
    var s = computeSplits({ amountBaseMinor: amt, method: SPLIT_EQUAL, participants: ps, payerMemberId: payer });
    assertSplitsBalance(s, amt);
    expenses.push({ id: 'e' + n, payerMemberId: payer, amountBaseMinor: amt });
    s.forEach(function (x) { splits.push({ expenseId: 'e' + n, memberId: x.memberId, shareMinor: x.shareMinor }); });
  }
  var bal = computeBalances(members, expenses, splits);
  eq(bal.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);

  var tr = suggestTransfers(bal);
  ok(tr.length <= members.length - 1, '轉帳筆數 ' + tr.length + ' 應 <= 4');
  // 依建議轉完帳後，每個人的淨額都要歸零
  var after = {}; bal.forEach(function (b) { after[b.memberId] = b.netMinor; });
  tr.forEach(function (t) { after[t.fromMemberId] += t.amountMinor; after[t.toMemberId] -= t.amountMinor; });
  members.forEach(function (m) { eq(after[m.id], 0, m.id + ' 結算後應歸零'); });
});

test('已還款後淨額歸零', function () {
  var exp = [{ id:'e1', payerMemberId:'a', amountBaseMinor: 1000 }];
  var sp  = computeSplits({amountBaseMinor:1000, method:SPLIT_EQUAL, participants:['a','b'], payerMemberId:'a'});
  var before = computeBalances(M, exp, sp);
  var byId = {}; before.forEach(function (b) { byId[b.memberId] = b.netMinor; });
  eq(byId.b, -500);
  // 海星把 500 還給安妮亞
  var after = computeBalances(M, exp, sp, [{ fromMemberId:'b', toMemberId:'a', amountMinor:500 }]);
  var byId2 = {}; after.forEach(function (b) { byId2[b.memberId] = b.netMinor; });
  eq(byId2.a, 0);
  eq(byId2.b, 0);
  eq(suggestTransfers(after), []);
});

test('部分還款仍精確', function () {
  var exp = [{ id:'e1', payerMemberId:'a', amountBaseMinor: 1000 }];
  var sp  = computeSplits({amountBaseMinor:1000, method:SPLIT_EQUAL, participants:['a','b'], payerMemberId:'a'});
  var after = computeBalances(M, exp, sp, [{ fromMemberId:'b', toMemberId:'a', amountMinor:200 }]);
  eq(after.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
  var t = suggestTransfers(after);
  eq(t[0].amountMinor, 300);
});
