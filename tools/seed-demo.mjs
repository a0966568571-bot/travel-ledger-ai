// 產生 Demo 用的假旅程（人名、金額都是虛構的），輸出成 SQL。
// 用法：node tools/seed-demo.mjs > /tmp/demo.sql
//       npx wrangler d1 execute travel-ledger-db --remote --file /tmp/demo.sql
// 帳是經過 core 的 apiSaveExpense 算出來的，不是手寫的分攤金額。
import { API, TABLES, __run } from '../worker/core.gen.js';

const tables = Object.fromEntries(Object.keys(TABLES).map((t) => [t, []]));
const journal = [];
function call(fn, ...args) {
  const r = __run(tables, API[fn], args);
  if (!r.result.ok) throw new Error(fn + '：' + r.result.error);
  journal.push(...r.journal);
  return r.result.data;
}

const { tripId } = call('apiCreateTrip', {
  name: '大阪五天', startDate: '2026-12-17', endDate: '2026-12-21',
  members: [{ name: '我' }, { name: '小美' }, { name: '阿哲' }], currencies: [{ code: 'JPY', rate: 0.21 }]
});
const id = Object.fromEntries(call('apiGetTrip', tripId, null).members.map((m) => [m.name, m.id]));
const all = Object.values(id);
const add = (date, item, amount, currency, category, payer, split, note = '') => call('apiSaveExpense', {
  tripId, date, item, amount: String(amount), currency, category, note, payerMemberId: id[payer],
  splitMethod: split === 'all' ? 'EQUAL' : 'FULL', participants: all, targetMemberId: id[split] || id['我']
});

add('2026-12-17', '南海電鐵 關西機場→難波', 970, 'JPY', '交通', '我', '我');
add('2026-12-17', '難波飯店 四晚', 14400, 'TWD', '住宿', '我', 'all', '刷卡');
add('2026-12-17', '道頓堀 章魚燒', 1500, 'JPY', '餐飲', '小美', 'all');
add('2026-12-18', '大阪城天守閣門票', 1800, 'JPY', '門票娛樂', '阿哲', 'all');
add('2026-12-18', '黑門市場 海鮮丼', 6600, 'JPY', '餐飲', '我', 'all');
add('2026-12-19', '環球影城門票', 6150, 'TWD', '門票娛樂', '小美', 'all', '刷卡');
add('2026-12-19', '便利商店 飯糰和茶', 486, 'JPY', '餐飲', '我', '我');
add('2026-12-20', 'ICOCA 儲值', 2000, 'JPY', '交通', '我', '我');
add('2026-12-20', '心齋橋藥妝', 1286, 'TWD', '購物', '我', '我', '刷卡');

const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
for (const j of journal) {
  if (j.op !== 'insert') throw new Error('示範資料應該只有新增，卻出現 ' + j.op);
  const c = Object.keys(j.row);
  console.log(`INSERT INTO ${j.table} (${c.join(',')}) VALUES (${c.map((k) => q(j.row[k])).join(',')});`);
}
