// ---------- 建立旅程的幣別選單：把 script.html 裡 CURR-BEGIN～CURR-END 那段抽出來測 ----------
(function () {
  var src = readFile('web/script.html');
  var a = src.indexOf('// CURR-BEGIN'), b = src.indexOf('// CURR-END');
  if (a < 0 || b < 0) throw new Error('script.html 找不到 CURR-BEGIN / CURR-END 標記');
  (0, eval)(src.slice(a, b));
})();

test('幣別選單：完整清單 18 個不重複，每個都有國旗和參考匯率', function () {
  eq(ALL_CURRENCIES.length, 18);
  eq(ALL_CURRENCIES.filter(function (c, i) { return ALL_CURRENCIES.indexOf(c) === i; }).length, 18);
  ALL_CURRENCIES.forEach(function (c) { ok(CURRENCY_INFO[c] && CURRENCY_INFO[c].flag && CURRENCY_INFO[c].ref > 0, c); });
  ok(COMMON_CURRENCIES.indexOf('THB') < 0, '泰銖不在常用 6 個');
});
test('幣別選單：沒用過任何幣別時，按鈕是常用 6 個，更多是其餘 12 個（含泰銖）', function () {
  var r = currencyChips([]);
  eq(r.chips.join(','), 'JPY,KRW,USD,EUR,HKD,AUD');
  eq(r.more.length, 12);
  ok(r.more.indexOf('THB') >= 0);
  eq(r.more.filter(function (c) { return r.chips.indexOf(c) >= 0; }).length, 0, '按鈕和更多不能重複');
});
test('幣別選單：用過的排前面，被擠掉的常用幣別移到更多', function () {
  var r = currencyChips(['VND', 'AUD']);
  eq(r.chips.join(','), 'VND,AUD,JPY,KRW,USD,EUR');
  ok(r.more.indexOf('HKD') >= 0, '港幣被擠到更多');
  ok(r.more.indexOf('VND') < 0, '已經在按鈕上的不會出現在更多');
  eq(r.more.length, 12);
});
test('幣別選單：用過的清單會清理大小寫、台幣、格式錯誤與重複，最多 6 個', function () {
  eq(currencyChips(['krw', 'TWD', 'X1', 'KRW', '']).chips.join(','), 'KRW,JPY,USD,EUR,HKD,AUD');
  eq(currencyChips(['THB', 'VND', 'SGD', 'CNY', 'GBP', 'MYR', 'MOP']).chips.join(','), 'THB,VND,SGD,CNY,GBP,MYR');
});
test('幣別選單：自己打過的冷門幣別也會排到按鈕上', function () {
  var r = currencyChips(['TRY']);
  eq(r.chips.join(','), 'TRY,JPY,KRW,USD,EUR,HKD');
  eq(r.more.length, 13, '澳幣被擠到更多，更多是 18 個扣掉按鈕上的 5 個');
});
test('幣別選單：標籤與參考匯率文字', function () {
  eq(currencyLabel('JPY'), '🇯🇵 JPY');
  eq(currencyLabel('TRY'), 'TRY', '清單外的幣別沒有國旗');
  eq(currencyRefText('KRW'), '約 0.023');
  eq(currencyRefText('TRY'), '匯率', '清單外的幣別沒有參考值');
});
