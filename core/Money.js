/**
 * Money.js — 金額處理
 *
 * 核心規則：所有金額在系統內都以「整數最小單位」儲存與計算，永不使用浮點數。
 *   TWD 1500      -> 1500      (0 位小數)
 *   AUD 12.34     -> 1234      (2 位小數)
 *   JPY 1200      -> 1200      (0 位小數)
 *
 * 這樣分帳的餘數可以被精確分配，任何情況下 sum(每人分攤) === 總金額。
 */

// 沒有小數位的幣別。TWD 列在這裡是刻意的產品決定：
// 台幣分帳到「元」為止，不會出現 133.33 元這種無法實際轉帳的數字。
var ZERO_DECIMAL_CURRENCIES = ['TWD', 'JPY', 'KRW', 'VND', 'IDR', 'CLP', 'ISK', 'HUF'];

var BASE_CURRENCY = 'TWD';

function currencyDecimals(code) {
  return ZERO_DECIMAL_CURRENCIES.indexOf(String(code).toUpperCase()) >= 0 ? 0 : 2;
}

function currencyFactor(code) {
  return Math.pow(10, currencyDecimals(code));
}

/** 四捨五入，負數對稱（-2.5 -> -3），避免退款金額有偏差 */
function roundHalfAwayFromZero(x) {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

/**
 * 把使用者輸入的字串/數字轉成整數最小單位。
 * 接受 "1,234.5"、"  88 "、-500（退款）。輸入無效時丟出錯誤。
 */
function toMinor(input, code) {
  if (input === null || input === undefined || input === '') {
    throw new Error('金額不可空白');
  }
  var s = String(input).replace(/[,\s_]/g, '');
  if (!/^-?\d*\.?\d*$/.test(s) || s === '' || s === '-' || s === '.') {
    throw new Error('金額格式不正確：' + input);
  }
  var neg = s.charAt(0) === '-';
  if (neg) s = s.slice(1);

  var parts = s.split('.');
  var intPart = parts[0] || '0';
  var fracPart = parts[1] || '';
  var dec = currencyDecimals(code);

  // 多餘的小數位四捨五入掉，而不是直接截斷
  var scaled = Number(intPart) * Math.pow(10, dec);
  if (fracPart.length > 0) {
    scaled += Number('0.' + fracPart) * Math.pow(10, dec);
  }
  var minor = roundHalfAwayFromZero(scaled);
  if (!isFinite(minor)) throw new Error('金額超出可處理範圍：' + input);
  return neg ? -minor : minor;
}

/** 整數最小單位 -> 顯示用字串（不含幣別代號） */
function fromMinor(minor, code) {
  var dec = currencyDecimals(code);
  var neg = minor < 0;
  var abs = Math.abs(Math.round(minor));
  var s;
  if (dec === 0) {
    s = String(abs);
  } else {
    var f = Math.pow(10, dec);
    var i = Math.floor(abs / f);
    var r = abs - i * f;
    s = String(i) + '.' + String(r + f).slice(1);
  }
  // 千分位
  var bits = s.split('.');
  bits[0] = bits[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + bits.join('.');
}

/** 整數最小單位 -> 一般數字（只用於寫進試算表的數值欄與圖表，不用於計算） */
function minorToNumber(minor, code) {
  return minor / currencyFactor(code);
}

/**
 * 外幣換算成台幣。
 * rate 的定義是「1 外幣 = rate TWD」，由使用者在旅程設定中自行輸入。
 * 換算結果同樣是整數最小單位（台幣為整數元）。
 */
function convertToBase(amountMinor, fromCode, rate) {
  if (String(fromCode).toUpperCase() === BASE_CURRENCY) return Math.round(amountMinor);
  var r = Number(rate);
  if (!isFinite(r) || r <= 0) throw new Error('匯率不正確：' + rate);
  var major = amountMinor / currencyFactor(fromCode);
  return roundHalfAwayFromZero(major * r * currencyFactor(BASE_CURRENCY));
}

if (typeof module !== 'undefined') {
  module.exports = {
    currencyDecimals: currencyDecimals, toMinor: toMinor, fromMinor: fromMinor,
    convertToBase: convertToBase, minorToNumber: minorToNumber
  };
}
