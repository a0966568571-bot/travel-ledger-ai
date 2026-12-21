import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLlm } from '../../worker/llm.js';

const quota = { run: async () => { throw new Error('4006: you have used up your daily free allocation of 10,000 neurons'); } };
const ok = { choices: [{ message: { content: 'hi' } }] };

test('Cloudflare 額度用完 → 自動換 Gemini，之後不再回頭', async (t) => {
  let cf = 0; const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, o) => { sent.push([url, o]); return Response.json(ok); });
  const llm = makeLlm({ AI: { run: async () => { cf++; return quota.run(); } }, GEMINI_API_KEY: 'test-key' });
  assert.deepEqual(await llm([{ role: 'user', content: 'x' }], []), ok);
  await llm([{ role: 'user', content: 'y' }], []);
  assert.equal(cf, 1);
  assert.equal(sent.length, 2);
  assert.match(sent[0][0], /generativelanguage\.googleapis\.com/);
  assert.equal(llm.provider(), 'Gemini');
});

test('Cloudflare 正常時不會呼叫 Gemini', async (t) => {
  const f = t.mock.method(globalThis, 'fetch', async () => Response.json(ok));
  const llm = makeLlm({ AI: { run: async () => ok }, GEMINI_API_KEY: 'test-key' });
  await llm([], []);
  assert.equal(f.mock.callCount(), 0);
  assert.equal(llm.provider(), 'Cloudflare');
});

test('沒設備援 → 保留原本的額度錯誤，不洩漏金鑰', async () => {
  await assert.rejects(makeLlm({ AI: quota })([], []), /4006/);
});
