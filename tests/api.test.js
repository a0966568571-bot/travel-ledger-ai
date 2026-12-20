// ---------- 端到端：透過真正的 Api.js 端點操作，驗證資料進出正確 ----------

function unwrap(r) {
  if (!r.ok) throw new Error('端點回傳失敗：' + r.error);
  return r.data;
}
function expectFail(r, contains) {
  if (r.ok) throw new Error('預期會失敗但成功了');
  if (contains && String(r.error).indexOf(contains) < 0) {
    throw new Error('錯誤訊息不符，實際是：' + r.error);
  }
}

setup();

var TRIP = unwrap(apiCreateTrip({
  name: '2026 墨爾本', startDate: '2026-01-17', endDate: '2026-01-27',
  members: [{ name: '安妮亞', email: 'anya@example.com' }, { name: '海星' }, { name: '阿明' }],
  currencies: [{ code: 'AUD', rate: 20.45 }]
})).tripId;

function bundle() { return unwrap(apiGetTrip(TRIP, null)); }
function mid(name) {
  var m = bundle().members.filter(function (x) { return x.name === name; })[0];
  return m && m.id;
}

test('建立旅程：成員與匯率都存進去了', function () {
  var b = bundle();
  eq(b.trip.name, '2026 墨爾本');
  eq(b.members.length, 3);
  eq(b.currencies.length, 1);
  eq(b.currencies[0].code, 'AUD');
  eq(b.currencies[0].rate, 20.45);
});

test('旅程名稱空白會被擋下來', function () {
  expectFail(apiCreateTrip({ name: '  ', members: [{ name: 'A' }], currencies: [] }), '旅程名稱');
});
test('成員重名會被擋下來', function () {
  expectFail(apiCreateTrip({ name: 'X', members: [{ name: 'A' }, { name: 'A' }], currencies: [] }), '重複');
});
test('同名旅程可以並存（用 id 不是用名稱）', function () {
  var a = unwrap(apiCreateTrip({ name: '同名測試', members: [{ name: 'A' }], currencies: [] })).tripId;
  var b = unwrap(apiCreateTrip({ name: '同名測試', members: [{ name: 'B' }], currencies: [] })).tripId;
  ok(a !== b);
  eq(unwrap(apiGetTrip(a, null)).members[0].name, 'A');
  eq(unwrap(apiGetTrip(b, null)).members[0].name, 'B');
});

var ANYA = mid('安妮亞'), HAI = mid('海星'), MING = mid('阿明');

test('記一筆台幣（刷卡）：平分三人', function () {
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2026-01-18', item: '晚餐', amount: '1000', currency: 'TWD',
    category: '餐飲', payerMemberId: ANYA, splitMethod: 'EQUAL',
    participants: [ANYA, HAI, MING], note: '刷卡'
  }));
  var e = bundle().expenses[0];
  eq(e.amountMinor, 1000);
  eq(e.amountBaseMinor, 1000);
  eq(e.rateUsed, 1);
  eq(e.splits.length, 3);
  eq(e.splits.reduce(function (s, x) { return s + x.shareMinor; }, 0), 1000);
});

test('記一筆外幣（現金）：用旅程匯率換算並快照', function () {
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2026-01-19', item: '咖啡', amount: '12.50', currency: 'AUD',
    category: '餐飲', payerMemberId: HAI, splitMethod: 'EQUAL', participants: [HAI, MING]
  }));
  var e = bundle().expenses.filter(function (x) { return x.item === '咖啡'; })[0];
  eq(e.amountMinor, 1250);        // AUD 12.50 -> 1250 分
  eq(e.rateUsed, 20.45);
  eq(e.amountBaseMinor, 256);     // 12.5 * 20.45 = 255.625 -> 256 元
  eq(e.splits.reduce(function (s, x) { return s + x.shareMinor; }, 0), 256);
});

test('改旅程匯率不會回溯改寫已記過的帳', function () {
  unwrap(apiUpdateTrip(TRIP, { currencies: [{ code: 'AUD', rate: 22.00 }] }));
  var e = bundle().expenses.filter(function (x) { return x.item === '咖啡'; })[0];
  eq(e.rateUsed, 20.45, '舊帳的匯率必須維持 20.45');
  eq(e.amountBaseMinor, 256, '舊帳的台幣金額不能被改掉');

  // 之後新增的帳才用新匯率
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2026-01-20', item: '車票', amount: '10', currency: 'AUD',
    category: '交通', payerMemberId: MING, splitMethod: 'EQUAL', participants: [ANYA, HAI, MING]
  }));
  var n = bundle().expenses.filter(function (x) { return x.item === '車票'; })[0];
  eq(n.rateUsed, 22);
  eq(n.amountBaseMinor, 220);
  unwrap(apiUpdateTrip(TRIP, { currencies: [{ code: 'AUD', rate: 20.45 }] }));  // 改回來
});

test('沒設定匯率的幣別會給出清楚的錯誤', function () {
  expectFail(apiSaveExpense({
    tripId: TRIP, date: '2026-01-20', item: '拉麵', amount: '1200', currency: 'JPY',
    payerMemberId: ANYA, splitMethod: 'EQUAL', participants: [ANYA]
  }), 'JPY');
});

test('金額為 0 會被擋下來', function () {
  expectFail(apiSaveExpense({
    tripId: TRIP, date: '2026-01-20', item: '空的', amount: '0', currency: 'TWD',
    payerMemberId: ANYA, splitMethod: 'EQUAL', participants: [ANYA]
  }), '0');
});
test('項目空白會被擋下來', function () {
  expectFail(apiSaveExpense({
    tripId: TRIP, date: '2026-01-20', item: '  ', amount: '100', currency: 'TWD',
    payerMemberId: ANYA, splitMethod: 'EQUAL', participants: [ANYA]
  }), '消費項目');
});
test('付款人不是這趟成員會被擋下來', function () {
  expectFail(apiSaveExpense({
    tripId: TRIP, date: '2026-01-20', item: '亂填', amount: '100', currency: 'TWD',
    payerMemberId: 'not-a-member', splitMethod: 'EQUAL', participants: [ANYA]
  }), '付款人');
});

test('「指定某人全額」的對象有被存下來，編輯時還原得回來', function () {
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2026-01-21', item: '海星的紀念品', amount: '800', currency: 'TWD',
    category: '購物', payerMemberId: ANYA, splitMethod: 'FULL', targetMemberId: HAI
  }));
  var e = bundle().expenses.filter(function (x) { return x.item === '海星的紀念品'; })[0];
  eq(e.splitMeta.targetMemberId, HAI, 'split_meta 必須記住是誰的消費');
  eq(e.splits.length, 1);
  eq(e.splits[0].memberId, HAI);
  eq(e.splits[0].shareMinor, 800);
});

test('編輯不會弄丟幣別，也不會弄丟分帳設定', function () {
  var e = bundle().expenses.filter(function (x) { return x.item === '咖啡'; })[0];
  unwrap(apiSaveExpense({
    id: e.id, tripId: TRIP, date: e.date, item: '咖啡（改）', amount: '12.50',
    currency: 'AUD', category: '餐飲', payerMemberId: HAI,
    splitMethod: 'EQUAL', participants: [HAI, MING]
  }));
  var e2 = bundle().expenses.filter(function (x) { return x.item === '咖啡（改）'; })[0];
  eq(e2.currency, 'AUD', '幣別不能被改掉');
  eq(e2.rateUsed, 20.45, '編輯時要沿用原本的匯率快照');
  eq(e2.amountBaseMinor, 256);
  eq(e2.splits.length, 2);
});

test('編輯後不會留下舊的分攤紀錄', function () {
  var e = bundle().expenses.filter(function (x) { return x.item === '晚餐'; })[0];
  unwrap(apiSaveExpense({
    id: e.id, tripId: TRIP, date: e.date, item: '晚餐', amount: '1000', currency: 'TWD',
    category: '餐飲', payerMemberId: ANYA, splitMethod: 'EQUAL', participants: [ANYA, HAI]
  }));
  var e2 = bundle().expenses.filter(function (x) { return x.item === '晚餐'; })[0];
  eq(e2.splits.length, 2, '應該只剩兩個人分攤');
  eq(e2.splits.reduce(function (s, x) { return s + x.shareMinor; }, 0), 1000);
});

test('自訂金額加總不符會擋下來並說明差額', function () {
  expectFail(apiSaveExpense({
    tripId: TRIP, date: '2026-01-22', item: '亂填自訂', amount: '1000', currency: 'TWD',
    payerMemberId: ANYA, splitMethod: 'EXACT',
    exact: [{ memberId: ANYA, amount: '600' }, { memberId: HAI, amount: '300' }]
  }), '不符');
});

test('自訂金額用外幣填也算得對', function () {
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2026-01-22', item: '共乘計程車', amount: '30', currency: 'AUD',
    category: '交通', payerMemberId: ANYA, splitMethod: 'EXACT',
    exact: [{ memberId: ANYA, amount: '20' }, { memberId: HAI, amount: '10' }]
  }));
  var e = bundle().expenses.filter(function (x) { return x.item === '共乘計程車'; })[0];
  eq(e.amountBaseMinor, 614);   // 30 * 20.45 = 613.5 -> 614
  eq(e.splits.reduce(function (s, x) { return s + x.shareMinor; }, 0), 614, '換算誤差要被吸收，總和必須相符');
});

test('退款（負數）可以記，也會反映在結算', function () {
  var before = bundle().balances.reduce(function (s, x) { return s + x.netMinor; }, 0);
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2026-01-23', item: '退房退款', amount: '-600', currency: 'TWD',
    category: '住宿', payerMemberId: ANYA, splitMethod: 'EQUAL', participants: [ANYA, HAI, MING]
  }));
  var b = bundle();
  var e = b.expenses.filter(function (x) { return x.item === '退房退款'; })[0];
  eq(e.amountBaseMinor, -600);
  eq(e.splits.reduce(function (s, x) { return s + x.shareMinor; }, 0), -600);
  eq(b.balances.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
});

test('任何時候全體淨額總和都是 0', function () {
  eq(bundle().balances.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
});

test('轉帳建議照著轉完，每個人都歸零', function () {
  var b = bundle();
  var net = {};
  b.balances.forEach(function (x) { net[x.memberId] = x.netMinor; });
  b.transfers.forEach(function (t) { net[t.fromMemberId] += t.amountMinor; net[t.toMemberId] -= t.amountMinor; });
  Object.keys(net).forEach(function (k) { eq(net[k], 0, k + ' 應歸零'); });
  ok(b.transfers.length <= 2, '三個人最多兩筆轉帳，實際 ' + b.transfers.length);
});

test('成員改名不會影響任何歷史帳目', function () {
  var beforeNet = {};
  bundle().balances.forEach(function (x) { beforeNet[x.memberId] = x.netMinor; });
  unwrap(apiUpdateMember(HAI, { name: '海星星' }));
  var after = bundle();
  eq(after.members.filter(function (m) { return m.id === HAI; })[0].name, '海星星');
  after.balances.forEach(function (x) { eq(x.netMinor, beforeNet[x.memberId], x.name + ' 的淨額不該變'); });
  unwrap(apiUpdateMember(HAI, { name: '海星' }));
});

test('身上有帳的成員只會被標記退出，不會真的刪掉', function () {
  var r = unwrap(apiRemoveMember(MING));
  eq(r.softDeleted, true);
  var m = bundle().members.filter(function (x) { return x.id === MING; })[0];
  ok(m, '成員資料必須還在');
  eq(m.active, false);
  eq(bundle().balances.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
  unwrap(apiUpdateMember(MING, { active: true }));
});

test('刪除是軟刪除，而且救得回來', function () {
  var e = bundle().expenses.filter(function (x) { return x.item === '車票'; })[0];
  var n0 = bundle().expenses.length;
  unwrap(apiDeleteExpense(e.id));
  eq(bundle().expenses.length, n0 - 1);
  eq(bundle().balances.reduce(function (s, x) { return s + x.netMinor; }, 0), 0, '刪掉後帳還是要平');

  var del = unwrap(apiListDeleted(TRIP));
  eq(del.filter(function (d) { return d.id === e.id; }).length, 1);

  unwrap(apiRestoreExpense(e.id));
  eq(bundle().expenses.length, n0);
});

test('記一筆還款後，結算建議會相應減少', function () {
  var b = bundle();
  if (!b.transfers.length) return;
  var t = b.transfers[0];
  unwrap(apiAddSettlement({
    tripId: TRIP, fromMemberId: t.fromMemberId, toMemberId: t.toMemberId,
    amount: String(t.amountMinor), date: '2026-01-28', note: 'LINE Pay'
  }));
  var after = bundle();
  eq(after.balances.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
  ok(after.transfers.length < b.transfers.length ||
     after.transfers.reduce(function (s, x) { return s + x.amountMinor; }, 0) <
     b.transfers.reduce(function (s, x) { return s + x.amountMinor; }, 0), '未結金額應該變少');
});

test('自己還給自己會被擋下來', function () {
  expectFail(apiAddSettlement({ tripId: TRIP, fromMemberId: ANYA, toMemberId: ANYA, amount: '100' }), '同一個人');
});

test('用 Google 信箱能自動認出是誰', function () {
  __ACTIVE_EMAIL = 'anya@example.com';
  eq(unwrap(apiGetTrip(TRIP, null)).meId, ANYA);
  __ACTIVE_EMAIL = '';
  eq(unwrap(apiGetTrip(TRIP, null)).meId, ANYA, '認不出信箱時，用建立旅程時存下的第一位成員');
  eq(unwrap(apiGetTrip(TRIP, HAI)).meId, ANYA, '資料庫已有設定時以資料庫為準，不被瀏覽器舊紀錄蓋掉');
});

test('預算存得起來也讀得回來', function () {
  unwrap(apiSetBudget(TRIP, '餐飲', '8000'));
  unwrap(apiSetBudget(TRIP, '餐飲', '9000'));   // 重複設定應該是更新不是新增
  var b = bundle().budgets.filter(function (x) { return x.category === '餐飲'; });
  eq(b.length, 1);
  eq(b[0].amountBaseMinor, 9000);
});

test('刪除旅程後就不在清單裡了，但別的旅程不受影響', function () {
  var tmp = unwrap(apiCreateTrip({ name: '誤建的旅程', members: [{ name: 'A' }], currencies: [] })).tripId;
  ok(unwrap(apiBootstrap()).trips.some(function (t) { return t.id === tmp; }));
  unwrap(apiDeleteTrip(tmp));
  ok(!unwrap(apiBootstrap()).trips.some(function (t) { return t.id === tmp; }));
  ok(unwrap(apiBootstrap()).trips.some(function (t) { return t.id === TRIP; }));
});

test('欄位順序被人手動調換後，讀寫仍然正確', function () {
  var sh = __FAKE_SS.getSheetByName('members');
  var headers = sh.data[0];
  var i = headers.indexOf('name'), j = headers.indexOf('email');
  // 連同標題列一起對調，模擬有人在試算表裡把欄位拖來拖去
  sh.data.forEach(function (row) { var t = row[i]; row[i] = row[j]; row[j] = t; });
  invalidateCache_();
  bumpDataVersion_();   // 測試直接改試算表、繞過寫入層，要手動讓伺服器快取失效
  eq(bundle().members.filter(function (m) { return m.id === ANYA; })[0].name, '安妮亞',
     '用標題讀取，欄位換位置也不該壞');
});

// ---------- 自訂分類 ----------

test('建立旅程時就有預設分類', function () {
  var cats = bundle().categories.map(function (c) { return c.name; });
  eq(cats.length, 6);
  ok(cats.indexOf('餐飲') >= 0 && cats.indexOf('雜支') >= 0);
  ok(bundle().categories[0].id !== '', '應該是資料庫裡真正的分類，不是預設值');
});

test('可以新增自訂分類', function () {
  unwrap(apiAddCategory(TRIP, '伴手禮'));
  var cats = bundle().categories.map(function (c) { return c.name; });
  eq(cats[cats.length - 1], '伴手禮', '新分類要排在最後');
});
test('分類名稱重複會被擋下來', function () {
  expectFail(apiAddCategory(TRIP, '伴手禮'), '已經有');
});
test('分類名稱空白會被擋下來', function () {
  expectFail(apiAddCategory(TRIP, '   '), '不可空白');
});

test('分類改名會一併更新已經記過的帳', function () {
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2026-01-24', item: '磁鐵', amount: '250', currency: 'TWD',
    category: '伴手禮', payerMemberId: ANYA, splitMethod: 'EQUAL', participants: [ANYA]
  }));
  var cat = bundle().categories.filter(function (c) { return c.name === '伴手禮'; })[0];
  unwrap(apiRenameCategory(TRIP, cat.id, '紀念品'));
  var b = bundle();
  eq(b.categories.filter(function (c) { return c.name === '紀念品'; }).length, 1);
  eq(b.expenses.filter(function (e) { return e.item === '磁鐵'; })[0].category, '紀念品',
     '舊帳的分類文字也要跟著改，統計才不會分裂');
});

test('刪除分類不會動到已經記過的帳', function () {
  var cat = bundle().categories.filter(function (c) { return c.name === '紀念品'; })[0];
  var r = unwrap(apiDeleteCategory(TRIP, cat.id));
  eq(r.stillUsedBy, 1, '要告訴使用者還有幾筆舊帳在用');
  var b = bundle();
  eq(b.categories.filter(function (c) { return c.name === '紀念品'; }).length, 0);
  eq(b.expenses.filter(function (e) { return e.item === '磁鐵'; })[0].category, '紀念品',
     '舊帳的分類文字要保留');
});

test('不能把分類刪到一個都不剩', function () {
  var t = unwrap(apiCreateTrip({ name: '分類測試', members: [{ name: 'A' }], currencies: [] })).tripId;
  var cats = unwrap(apiGetTrip(t, null)).categories;
  for (var i = 0; i < cats.length - 1; i++) unwrap(apiDeleteCategory(t, cats[i].id));
  expectFail(apiDeleteCategory(t, cats[cats.length - 1].id), '至少');
});

// ---------- 行前預付 ----------

test('行前預付會被存下來', function () {
  unwrap(apiSaveExpense({
    tripId: TRIP, date: '2025-11-02', item: '來回機票', amount: '18000', currency: 'TWD',
    category: '交通', payerMemberId: ANYA, splitMethod: 'EQUAL',
    participants: [ANYA, HAI, MING], prepaid: true
  }));
  var e = bundle().expenses.filter(function (x) { return x.item === '來回機票'; })[0];
  eq(e.prepaid, true);
  eq(e.splits.reduce(function (s, x) { return s + x.shareMinor; }, 0), 18000, '行前預付一樣要分帳');
  eq(bundle().balances.reduce(function (s, x) { return s + x.netMinor; }, 0), 0);
});

test('行前預付編輯後仍然是行前預付', function () {
  var e = bundle().expenses.filter(function (x) { return x.item === '來回機票'; })[0];
  unwrap(apiSaveExpense({
    id: e.id, tripId: TRIP, date: e.date, item: '來回機票', amount: '18500', currency: 'TWD',
    category: '交通', payerMemberId: ANYA, splitMethod: 'EQUAL',
    participants: [ANYA, HAI, MING], prepaid: true
  }));
  eq(bundle().expenses.filter(function (x) { return x.item === '來回機票'; })[0].prepaid, true);
});

// ---------- 收據照片 ----------

var TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('可以上傳收據照片', function () {
  var e = bundle().expenses.filter(function (x) { return x.item === '晚餐'; })[0];
  var r = unwrap(apiUploadReceipt(e.id, TINY_PNG, 'r.png'));
  ok(r.receiptUrl.indexOf('drive.google.com') >= 0);
  var e2 = bundle().expenses.filter(function (x) { return x.item === '晚餐'; })[0];
  eq(e2.receiptUrl, r.receiptUrl);
  eq(__DRIVE[r.receiptId].sharing, 'ANYONE_WITH_LINK/VIEW', '朋友要看得到圖，必須是連結可檢視');
});

test('重新上傳會把舊照片丟到垃圾桶，不留孤兒檔案', function () {
  var e = bundle().expenses.filter(function (x) { return x.item === '晚餐'; })[0];
  var oldId = e.receiptId;
  unwrap(apiUploadReceipt(e.id, TINY_PNG, 'r2.png'));
  eq(__DRIVE[oldId].trashed, true);
});

test('移除收據', function () {
  var e = bundle().expenses.filter(function (x) { return x.item === '晚餐'; })[0];
  unwrap(apiDeleteReceipt(e.id));
  eq(bundle().expenses.filter(function (x) { return x.item === '晚餐'; })[0].receiptUrl, '');
});

test('非圖片會被擋下來', function () {
  var e = bundle().expenses[0];
  expectFail(apiUploadReceipt(e.id, 'data:application/pdf;base64,AAAA', 'x.pdf'), '圖片');
  expectFail(apiUploadReceipt(e.id, '這不是圖片', 'x'), '格式');
});

// ---------- 首頁摘要與分享 ----------

test('首頁摘要有金額、筆數與成員', function () {
  var t = unwrap(apiBootstrap()).trips.filter(function (x) { return x.id === TRIP; })[0];
  ok(t.expenseCount > 0);
  eq(t.memberNames.length, 3);
  var b = bundle();
  eq(t.totalBaseMinor, b.expenses.reduce(function (s, e) { return s + e.amountBaseMinor; }, 0));
});

test('分享文字包含每人收支與轉帳建議', function () {
  var r = unwrap(apiShareText(TRIP, null));
  ok(r.text.indexOf('2026 墨爾本') >= 0);
  ok(r.text.indexOf('安妮亞') >= 0);
  ok(r.text.indexOf('每人收支') >= 0);
  ok(r.text.split('\n').length > 5);
});

// ---------- 2026-09 修正：我是誰、排序、存帳回傳、伺服器快取 ----------

function nameIn(b, id) { var m = b.members.filter(function (x) { return x.id === id; })[0]; return m && m.name; }

test('我是誰：建立旅程時預設第一位成員，沒有信箱也認得、不必再問', function () {
  var t = unwrap(apiCreateTrip({ name: '釜山測試', members: [{ name: '我' }, { name: '朋友' }] })).tripId;
  var b = unwrap(apiGetTrip(t, null));
  eq(nameIn(b, b.meId), '我');
  eq(b.meSource, 'trip');
});

test('我是誰：改成別人之後，換一台裝置（沒有瀏覽器紀錄）也認得', function () {
  var t = unwrap(apiCreateTrip({ name: '同步測試', members: [{ name: '甲' }, { name: '乙' }] })).tripId;
  var yi = unwrap(apiGetTrip(t, null)).members.filter(function (m) { return m.name === '乙'; })[0].id;
  unwrap(apiSetMe(t, yi));
  var b = unwrap(apiGetTrip(t, null));
  eq(b.meId, yi, '另一台裝置沒有瀏覽器紀錄，也要認得是乙');
  eq(b.meSource, 'trip');
});

test('我是誰：不能設定成不屬於這趟旅程的人', function () {
  expectFail(apiSetMe(TRIP, 'no-such-member'), '不是這趟旅程的成員');
});

test('我是誰：舊試算表沒有 me_member_id 欄位時照常能用，設定時自動補欄位', function () {
  var t = unwrap(apiCreateTrip({ name: '舊版旅程', members: [{ name: '老王' }, { name: '小李' }] })).tripId;
  // 模擬這次部署前就存在的試算表：trips 表沒有 me_member_id 這一欄
  var sh = __FAKE_SS.getSheetByName('trips');
  var k = sh.data[0].indexOf('me_member_id');
  ok(k >= 0, '新建旅程時應該已經有這欄');
  sh.data.forEach(function (row) { row.splice(k, 1); });
  invalidateCache_(); bumpDataVersion_();

  var b = unwrap(apiGetTrip(t, null));
  eq(nameIn(b, b.meId), '老王', '沒有欄位時預設第一位成員');
  eq(b.meSource, 'default');
  var li = b.members.filter(function (m) { return m.name === '小李'; })[0].id;
  eq(unwrap(apiGetTrip(t, li)).meSource, 'claimed', '舊版瀏覽器記過的選擇仍然有效');

  unwrap(apiSetMe(t, li));
  ok(sh.data[0].indexOf('me_member_id') >= 0, '寫入時要自動補上欄位，不能默默丟掉');
  var b2 = unwrap(apiGetTrip(t, null));
  eq(b2.meId, li);
  eq(b2.meSource, 'trip');
});

test('明細排序：日期新的在前，同一天內最後編輯的在前', function () {
  var t = unwrap(apiCreateTrip({ name: '排序測試', members: [{ name: '我' }] })).tripId;
  var me = unwrap(apiGetTrip(t, null)).meId;
  function save(item, date, id) {
    return unwrap(apiSaveExpense({ id: id, tripId: t, date: date, item: item, amount: '100', currency: 'TWD',
      payerMemberId: me, splitMethod: 'FULL', targetMemberId: me })).expenseId;
  }
  function order() { return unwrap(apiGetTrip(t, null)).expenses.map(function (e) { return e.item; }).join('、'); }
  var a = save('早餐', '2026-09-10');
  var b = save('午餐', '2026-09-10');
  save('前一天的晚餐', '2026-09-09');
  var d = save('晚餐', '2026-09-10');
  // 測試跑太快，時間戳記可能落在同一毫秒，先明確指定
  [a, b, d].forEach(function (id, k) { update_('expenses', id, { updated_at: '2000-01-0' + (k + 1) + 'T00:00:00.000Z' }); });
  eq(order(), '晚餐、午餐、早餐、前一天的晚餐', '依最後編輯時間，新的在前');
  save('早餐（改）', '2026-09-10', a);
  eq(order(), '早餐（改）、晚餐、午餐、前一天的晚餐', '剛編輯過的排到當天最上面，但不會跑出那一天');
  update_('expenses', b, { updated_at: '', created_at: '2001-01-01T00:00:00.000Z' });
  eq(order(), '早餐（改）、午餐、晚餐、前一天的晚餐', '沒有編輯時間的舊資料（例如 Excel 匯入）退回用建立時間');
  ok(unwrap(apiGetTrip(t, null)).expenses[0]._i === undefined, '排序用的暫存欄位不能漏到前端');
});

test('存帳後直接回傳更新過的整趟資料，前端不必再抓一次', function () {
  var r = unwrap(apiSaveExpense({ tripId: TRIP, date: '2026-01-20', item: '回傳測試', amount: '300', currency: 'TWD',
    payerMemberId: ANYA, splitMethod: 'EQUAL', participants: [ANYA, HAI] }));
  ok(r.bundle && r.bundle.expenses.some(function (e) { return e.id === r.expenseId; }));
  eq(r.bundle.meId, ANYA);
});

test('伺服器快取：寫入之後一定讀到新資料', function () {
  var before = bundle().settlements.length;
  bundle();
  unwrap(apiAddSettlement({ tripId: TRIP, fromMemberId: HAI, toMemberId: ANYA, amount: '50' }));
  eq(bundle().settlements.length, before + 1);
});

test('伺服器快取：沒有寫入時，下一次讀取不再讀試算表', function () {
  bundle();
  var sh = __FAKE_SS.getSheetByName('expenses');
  var reads = 0, orig = FakeSheet.prototype.getDataRange;
  sh.getDataRange = function () { reads++; return orig.apply(sh, arguments); };
  invalidateCache_();   // 清掉同一次請求內的暫存，模擬下一次請求
  bundle();
  delete sh.getDataRange;
  eq(reads, 0);
});

test('伺服器快取：信箱這類因人而異的欄位不會被快取住', function () {
  __ACTIVE_EMAIL = 'a@x.com';
  eq(unwrap(apiBootstrap()).email, 'a@x.com');
  __ACTIVE_EMAIL = 'b@x.com';
  eq(unwrap(apiBootstrap()).email, 'b@x.com');
  __ACTIVE_EMAIL = 'anya@example.com';
  eq(unwrap(apiGetTrip(TRIP, null)).meSource, 'email');
  __ACTIVE_EMAIL = '';
  var b = unwrap(apiGetTrip(TRIP, null));
  eq(b.meId, ANYA);
  ok(b.meSource !== 'email', '信箱清掉之後不能還沿用上一個人的判斷');
});

test('首頁：用過的幣別依旅程新到舊排列、不重複，刪掉的旅程不算', function () {
  unwrap(apiCreateTrip({ name: '很久以前', startDate: '2020-01-01', members: [{ name: 'A' }],
    currencies: [{ code: 'jpy', rate: 0.2 }, { code: 'KRW', rate: 0.02 }] }));
  var newest = unwrap(apiCreateTrip({ name: '未來', startDate: '2030-01-01', members: [{ name: 'A' }],
    currencies: [{ code: 'VND', rate: 0.001 }, { code: 'JPY', rate: 0.21 }] })).tripId;
  var used = unwrap(apiBootstrap()).usedCurrencies;
  eq(used.slice(0, 2).join(','), 'VND,JPY', '最新的旅程用的排最前面');
  ok(used.indexOf('KRW') > used.indexOf('JPY'));
  eq(used.filter(function (c) { return c === 'JPY'; }).length, 1, '同一個幣別只出現一次，代碼統一大寫');
  unwrap(apiDeleteTrip(newest));
  ok(unwrap(apiBootstrap()).usedCurrencies.indexOf('VND') < 0, '刪掉的旅程不算');
});
