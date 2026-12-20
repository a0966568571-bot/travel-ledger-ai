var __pass = 0, __fail = 0, __failures = [];

function test(name, fn) {
  try { fn(); __pass++; }
  catch (e) { __fail++; __failures.push(name + '  →  ' + (e && e.message ? e.message : e)); }
}
function eq(actual, expected, msg) {
  var a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error((msg ? msg + ': ' : '') + '得到 ' + a + '，預期 ' + b);
}
function ok(cond, msg) { if (!cond) throw new Error(msg || '條件不成立'); }
function throws(fn, msg) {
  var threw = false;
  try { fn(); } catch (e) { threw = true; }
  if (!threw) throw new Error(msg || '預期會丟出錯誤，但沒有');
}
function report() {
  print('');
  __failures.forEach(function (f) { print('  ✗ ' + f); });
  print('通過 ' + __pass + ' / 失敗 ' + __fail);
  print(__fail === 0 ? 'RESULT: ALL PASS' : 'RESULT: FAIL');
}
