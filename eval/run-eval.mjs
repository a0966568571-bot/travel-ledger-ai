// AI 評測：把 cases.json 的句子丟給真的模型，對照期望值算正確率
// 用法：先開 npx wrangler dev，再 node eval/run-eval.mjs <tripId> [網址]
import { readFileSync, writeFileSync } from 'node:fs';
const [tripId, base = 'http://127.0.0.1:8787'] = process.argv.slice(2);
if (!tripId) { console.error('用法：node eval/run-eval.mjs <tripId> [網址]'); process.exit(1); }
const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

const trip = (await post('/api/rpc', { fn: 'apiGetTrip', args: [tripId, null] })).data;
const idOf = (name) => (trip.members.find((m) => m.name === name) || {}).id;
const yesterday = new Date(Date.now() + 8 * 3600e3 - 86400e3).toISOString().slice(0, 10);

let pass = 0, checks = 0, okChecks = 0;
const lines = ['| # | 輸入 | 結果 | 秒 | 不符合的地方 |', '|---|---|---|---|---|'];
// 同時送 5 題，縮短等待時間
const replies = []; const gate = Array.from({ length: 5 }, () => Promise.resolve());
cases.forEach((c, i) => { replies[i] = gate[i % 5] = gate[i % 5].then(() => post('/api/ai', { tripId, text: c.text })).catch((e) => ({ ok: false, error: String(e) })); });
for (const [i, c] of cases.entries()) {
  const r = await replies[i];
  const d = r.data || {};
  const first = (d.drafts || [])[0] || {};
  const bad = [];
  const want = (label, ok) => { checks++; if (ok) okChecks++; else bad.push(label); };
  const e = c.expect;
  if (!r.ok) bad.push('錯誤：' + r.error);
  want('kind=' + e.kind, d.kind === e.kind);
  if (e.n !== undefined) want('筆數=' + e.n, (d.drafts || []).length === e.n);
  for (const k of ['currency', 'amount', 'payment', 'category', 'splitMethod']) if (e[k] !== undefined) want(k + '=' + e[k], (d.drafts || []).every((x) => x[k] === e[k]));
  if (e.participants) want('分攤人數=' + e.participants, (d.drafts || []).every((x) => x.participants.length === e.participants));
  if (e.payer) want('付款人=' + e.payer, (d.drafts || []).every((x) => x.payerMemberId === idOf(e.payer)));
  if (e.date === 'yesterday') want('日期=昨天', first.date === yesterday);
  if (e.tool) want('用了 ' + e.tool, (d.steps || []).some((s) => s.tool === e.tool));
  if (!bad.length) pass++;
  lines.push(`| ${i + 1} | ${c.text.replace(/\|/g, '/').slice(0, 34)} | ${bad.length ? '❌' : '✅'} | ${((d.ms || 0) / 1000).toFixed(1)} | ${bad.join('、')} |`);
  console.log(bad.length ? '❌' : '✅', i + 1, c.text.slice(0, 30), bad.join('、'));
}
const summary = `案例全對 ${pass}/${cases.length}（${Math.round(pass / cases.length * 100)}%）；檢查項目 ${okChecks}/${checks}（${Math.round(okChecks / checks * 100)}%）`;
console.log('\n' + summary);
writeFileSync(new URL('./last-result.md', import.meta.url), `# AI 評測結果\n\n執行時間：${new Date().toISOString()}\n\n${summary}\n\n${lines.join('\n')}\n`);
