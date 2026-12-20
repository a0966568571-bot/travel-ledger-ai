// Worker 整合測試：前端送 /api/rpc → 記憶體核心邏輯 → 寫回（模擬的）D1 → 再讀回來
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeD1 } from './fake-d1.js';
import worker from '../../worker/index.js';

const env = { DB: new FakeD1(), ASSETS: { fetch: async () => new Response('static') } };
async function rpc(fn, ...args) {
  const r = await worker.fetch(new Request('http://x/api/rpc', { method: 'POST', body: JSON.stringify({ fn, args }) }), env);
  const j = await r.json();
  if (j.ok === false) throw new Error(j.error);
  return j.data;
}

let tripId, meId, mayId;
test('建立旅程後資料真的寫進 D1', async () => {
  const t = await rpc('apiCreateTrip', { name: '東京五天', startDate: '2026-12-18', endDate: '2026-12-22',
    members: [{ name: '我' }, { name: '小美' }], currencies: [{ code: 'JPY', rate: 0.21 }] });
  tripId = t.tripId || t.id || (t.trip && t.trip.id);
  assert.ok(tripId, '要回傳 tripId');
  const rows = env.DB.db.prepare('SELECT * FROM members WHERE trip_id=?').all(tripId);
  assert.equal(rows.length, 2);
  const b = await rpc('apiGetTrip', tripId, null);
  meId = b.meId; mayId = b.members.find((m) => m.name === '小美').id;
  assert.equal(b.members[0].id, meId, '第一位成員是我');
});

test('現金日圓平分：換算、分攤加總精確', async () => {
  const r = await rpc('apiSaveExpense', { tripId, date: '2026-12-18', item: '一蘭拉麵', amount: '1980', currency: 'JPY',
    category: '餐飲', payerMemberId: meId, splitMethod: 'EQUAL', participants: [meId, mayId] });
  const e = r.bundle.expenses.find((x) => x.id === r.expenseId);
  assert.equal(e.amountBaseMinor, Math.round(1980 * 0.21));
  assert.equal(e.splits.reduce((s, x) => s + x.shareMinor, 0), e.amountBaseMinor);
  const inDb = env.DB.db.prepare('SELECT COUNT(*) n FROM splits WHERE expense_id=?').get(r.expenseId);
  assert.equal(inDb.n, 2);
});

test('改旅程匯率不會改寫舊帳（rate_used 快照）', async () => {
  const b0 = await rpc('apiGetTrip', tripId, null);
  const before = b0.expenses[0].amountBaseMinor;
  const cur = b0.currencies.find((c) => c.code === 'JPY');
  await rpc('apiUpdateTrip', tripId, { currencies: [{ id: cur.id, code: 'JPY', rate: 0.3 }] });
  const b1 = await rpc('apiGetTrip', tripId, null);
  assert.equal(b1.expenses[0].amountBaseMinor, before);
});

test('刪除後可以復原，資料庫用 soft delete', async () => {
  const b = await rpc('apiGetTrip', tripId, null);
  const id = b.expenses[0].id;
  await rpc('apiDeleteExpense', id);
  assert.ok(env.DB.db.prepare('SELECT deleted_at FROM expenses WHERE id=?').get(id).deleted_at);
  await rpc('apiRestoreExpense', id);
  assert.equal((await rpc('apiGetTrip', tripId, null)).expenses.length, 1);
});

test('收據存進 D1，可以用網址讀回圖片', async () => {
  const b = await rpc('apiGetTrip', tripId, null);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const r = await rpc('apiUploadReceipt', b.expenses[0].id, 'data:image/png;base64,' + png, 'r.png');
  const res = await worker.fetch(new Request('http://x' + r.receiptUrl), env);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal((await res.arrayBuffer()).byteLength, 70);
});

test('匯出 CSV 有明細與結算，防公式注入', async () => {
  await rpc('apiSaveExpense', { tripId, date: '2026-12-19', item: '=HYPERLINK("x")', amount: '100', currency: 'TWD',
    category: '購物', payerMemberId: mayId, splitMethod: 'FULL', targetMemberId: meId });
  const r = await rpc('apiExportCsv', tripId, null);
  assert.match(r.fileName, /東京五天_分帳報表_\d{8}-\d{4}\.csv/);
  assert.match(r.csv, /一蘭拉麵/);
  assert.match(r.csv, /建議轉帳/);
  assert.match(r.csv, /'=HYPERLINK/);
});

test('不存在的端點、失敗的寫入不會動到資料庫', async () => {
  await assert.rejects(rpc('eval', '1'), /沒有這個功能/);
  const n0 = env.DB.db.prepare('SELECT COUNT(*) n FROM expenses').get().n;
  await assert.rejects(rpc('apiSaveExpense', { tripId, item: 'x', amount: '0', currency: 'TWD', payerMemberId: meId }), /金額/);
  assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM expenses').get().n, n0);
});

test('線上沒設通行碼 → 一律擋（fail closed）', async () => {
  const r = await worker.fetch(new Request('https://travel-ledger.example.workers.dev/api/rpc', { method: 'POST', body: JSON.stringify({ fn: 'apiBootstrap', args: [] }) }), env);
  assert.equal(r.status, 401);
});

test('設了通行碼：沒登入擋下，登入後放行', async () => {
  const env2 = { ...env, APP_PASSCODE: 'tokyo2026' };
  const call = (cookie) => worker.fetch(new Request('http://x/api/rpc', { method: 'POST', headers: cookie ? { cookie } : {}, body: JSON.stringify({ fn: 'apiBootstrap', args: [] }) }), env2);
  assert.equal((await call()).status, 401);
  assert.equal((await worker.fetch(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ passcode: 'wrong' }) }), env2)).status, 401);
  const ok = await worker.fetch(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ passcode: 'tokyo2026' }) }), env2);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call(cookie)).status, 200);
  assert.equal((await call('tl_auth=' + '0'.repeat(64))).status, 401);
});
