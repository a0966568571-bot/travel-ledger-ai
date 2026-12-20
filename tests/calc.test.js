// ---------- 金額計算機：把 script.html 裡 CALC-BEGIN～CALC-END 那段抽出來測 ----------
(function () {
  var src = readFile('web/script.html');
  var a = src.indexOf('// CALC-BEGIN'), b = src.indexOf('// CALC-END');
  if (a < 0 || b < 0) throw new Error('script.html 找不到 CALC-BEGIN / CALC-END 標記');
  (0, eval)(src.slice(a, b));
})();

function calc(expr, d) { return calcEval(expr, d === undefined ? 0 : d, false); }
function press(keys) { var e = ''; keys.split(' ').forEach(function (k) { e = calcPress(e, k); }); return e; }

test('計算機：先乘除後加減', function () {
  eq(calc('1200+350×2').value, '1900');
  eq(calc('10−2×3').value, '4');
  eq(calc('100÷4+1').value, '26');
});
test('計算機：一般鍵盤的 * / - 也能用', function () {
  eq(calc('12*3-6/2').value, '33');
});
test('計算機：沒有浮點誤差', function () {
  eq(calc('0.1+0.2', 2).value, '0.30');
  eq(calc('0.1+0.2', 2).minor, 30);
  eq(calc('1.1×3', 2).value, '3.30');
});
test('計算機：依幣別小數位四捨五入（遠離 0）', function () {
  eq(calc('10÷3').value, '3');
  eq(calc('10÷3', 2).value, '3.33');
  eq(calc('2÷3').value, '1');
  eq(calc('2.5').value, '3');
  eq(calc('−2.5').value, '-3');
  eq(calc('20.45×3', 2).value, '61.35');
});
test('計算機：負數（退款）', function () {
  eq(calc('−500').value, '-500');
  eq(calc('5×−2').value, '-10');
  eq(calc('−500', 2).value, '-500.00');
});
test('計算機：金額欄原本的千分位逗號也吃得下', function () {
  eq(calc('1,234.5+1', 2).value, '1235.50');
});
test('計算機：錯誤情況不會算出數字', function () {
  eq(calc('1÷0').ok, false);
  ok(calc('1÷0').error.indexOf('0') >= 0);
  eq(calc('').ok, false);
  eq(calc('12+').ok, false);
  eq(calc('1.2.3').ok, false);
  eq(calc('abc').ok, false);
  eq(calc('999999999999×999999999999').ok, false, '超大數字要擋');
});
test('計算機：即時預覽忽略還沒打完的運算子', function () {
  eq(calcEval('1200+', 0, true).value, '1200');
  eq(calcEval('5×−', 0, true).value, '5');
  eq(calcEval('−', 0, true).ok, false);
});
test('計算機：按鍵規則', function () {
  eq(press('1 + ×'), '1×', '連按兩個運算子，後按的取代前面的');
  eq(press('5 × −'), '5×−', '乘號後面可以接負號');
  eq(press('5 × − +'), '5+');
  eq(press('×'), '', '開頭不能是乘除');
  eq(press('− 5'), '−5', '開頭可以是負號');
  eq(press('0 0 7'), '7', '不會出現 007');
  eq(press('1 . . 5'), '1.5', '一個數字只能有一個小數點');
  eq(press('.'), '0.');
  eq(press('1 2 ⌫'), '1');
  eq(press('3 . +'), '3+', '小數點後直接按運算子，去掉多餘的小數點');
});
