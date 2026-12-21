import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeD1 } from './fake-d1.js';
import worker from '../../worker/index.js';

const env = { DB: new FakeD1(), MCP_TOKEN: 'test-token', ASSETS: { fetch: async () => new Response('static') } };
const send = (body, headers = { authorization: 'Bearer test-token' }, e = env, method = 'POST') =>
  worker.fetch(new Request('http://x/api/mcp', { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined }), e);
const call = async (method, params) => (await send({ jsonrpc: '2.0', id: 1, method, params })).json();
const rpc = async (fn, ...args) => (await (await worker.fetch(new Request('http://x/api/rpc', { method: 'POST', body: JSON.stringify({ fn, args }) }), env)).json()).data;

test('金鑰錯、沒帶、伺服器沒設定、外站來源 → 全部拒絕', async () => {
  const m = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  assert.equal((await send(m, {})).status, 401);
  assert.equal((await send(m, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await send(m, undefined, { ...env, MCP_TOKEN: undefined })).status, 401);
  assert.equal((await send(m, { authorization: 'Bearer test-token', origin: 'https://evil.example' })).status, 403);
});

test('握手、通知、GET、未知方法', async () => {
  const r = await call('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(r.result.protocolVersion, '2025-06-18');
  assert.equal((await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.equal((await send(null, undefined, env, 'GET')).status, 405);
  assert.equal((await call('nope')).error.code, -32601);
});

test('只提供唯讀工具，查得到自己的份額，資料庫不變', async () => {
  const t = await rpc('apiCreateTrip', { name: '東京五天', startDate: '2026-12-18', endDate: '2026-12-22', members: [{ name: '我' }, { name: '小美' }], currencies: [{ code: 'JPY', rate: 0.21 }] });
  const id = t.tripId || t.id || t.trip.id;
  const b = await rpc('apiGetTrip', id, null);
  await rpc('apiSaveExpense', { tripId: id, date: '2026-12-18', item: '拉麵', amount: '1980', currency: 'JPY', category: '餐飲', payerMemberId: b.meId, splitMethod: 'EQUAL', participants: b.members.map((m) => m.id) });
  const dump = () => JSON.stringify(['trips', 'expenses', 'splits', 'members'].map((x) => env.DB.db.prepare(`SELECT * FROM ${x}`).all()));
  const before = dump();
  const tools = (await call('tools/list')).result.tools;
  assert.deepEqual(tools.map((x) => x.name), ['list_trips', 'query_ledger']);
  assert.ok(tools.every((x) => x.annotations.readOnlyHint));
  assert.equal(JSON.parse((await call('tools/call', { name: 'list_trips' })).result.content[0].text)[0].name, '東京五天');
  const q = JSON.parse((await call('tools/call', { name: 'query_ledger', arguments: { trip: '東京五天', currency: 'JPY' } })).result.content[0].text);
  assert.equal(q.count, 1);
  assert.equal(q.my_share_by_currency.JPY, 990);
  assert.equal((await call('tools/call', { name: 'query_ledger', arguments: { trip: '火星' } })).result.isError, true);
  assert.equal((await call('tools/call', { name: 'draft_expense', arguments: {} })).error.code, -32602);
  assert.equal(dump(), before);
});
