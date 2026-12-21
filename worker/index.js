// index.js — Cloudflare Worker 進入點
//   POST /api/login        通行碼登入
//   POST /api/rpc          原本 google.script.run 的端點：{ fn, args }
//   POST /api/ai           AI 記帳助理：{ tripId, text, image, claimedMemberId }
//   POST /api/mcp          唯讀 MCP server（Bearer MCP_TOKEN）
//   GET  /receipt/:id      收據圖片
//   其他                    public/ 靜態檔（前端）
import { API, __run, buildTripBundle_ } from './core.gen.js';
import { loadTables, flush } from './d1.js';
import { isAuthed, login } from './auth.js';
import { handleMcp } from './mcp.js';
import { makeLlm } from './llm.js';
import { runAgent, MAX_TEXT, MAX_IMAGE_B64 } from './ai.js';

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

function todayIn(tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

async function handleRpc(req, env) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.fn !== 'string' || !Object.prototype.hasOwnProperty.call(API, body.fn)) {
    return json({ ok: false, error: '沒有這個功能' }, 400);
  }
  const args = Array.isArray(body.args) ? body.args : [];
  const tables = await loadTables(env.DB);
  const { result, journal } = __run(tables, API[body.fn], args);
  if (result && result.ok !== false) await flush(env.DB, journal);
  return json(result);
}

async function handleAi(req, env) {
  const body = await req.json().catch(() => ({}));
  const text = String(body.text || '').slice(0, MAX_TEXT);
  const image = body.image ? String(body.image) : '';
  if (!text.trim() && !image) return json({ ok: false, error: '請輸入內容或附上收據照片' }, 400);
  if (image && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > MAX_IMAGE_B64)) {
    return json({ ok: false, error: '照片格式不對或太大' }, 400);
  }
  const tables = await loadTables(env.DB);
  const { result: bundle } = __run(tables, buildTripBundle_, [String(body.tripId || ''), body.claimedMemberId || null]);
  if (!bundle || !bundle.trip) return json({ ok: false, error: '找不到旅程' }, 404);

  const llm = makeLlm(env);
  const t0 = Date.now();
  try {
    const out = await runAgent({ llm, bundle, text, imageDataUrl: image || null, today: todayIn('Asia/Taipei') });
    return json({ ok: true, data: { ...out, ms: Date.now() - t0, provider: llm.provider() } });
  } catch (e) {
    const msg = String(e && e.message || e);
    console.error('AI error', msg);
    if (/HTTP 50\d|timeout|timed out/i.test(msg)) return json({ ok: false, error: '備援 AI 現在太多人用，請等十幾秒再送一次。你輸入的內容還留著。' }, 503);
    if (/4006|neuron|quota|limit/i.test(msg)) return json({ ok: false, error: '今天的 AI 免費額度用完了，請先到「記帳」頁手動記。你輸入的內容還留著，之後可以再送一次。' }, 429);
    return json({ ok: false, error: 'AI 暫時無法回應，請再試一次或手動記帳' }, 502);
  }
}

async function handleReceipt(id, env) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response('Not found', { status: 404 });
  const row = await env.DB.prepare('SELECT mime, data FROM receipts WHERE id=?').bind(id).first();
  if (!row) return new Response('Not found', { status: 404 });
  const bin = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
  return new Response(bin, { headers: { 'content-type': row.mime, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p === '/api/login' && req.method === 'POST') return await login(req, env);
      if (p === '/api/mcp') return await handleMcp(req, env);
      if (p.startsWith('/api/') || p.startsWith('/receipt/')) {
        if (!(await isAuthed(req, env))) return json({ ok: false, error: '請先輸入通行碼', needLogin: true }, 401);
        if (p === '/api/rpc' && req.method === 'POST') return await handleRpc(req, env);
        if (p === '/api/ai' && req.method === 'POST') return await handleAi(req, env);
        if (p.startsWith('/receipt/')) return await handleReceipt(p.slice('/receipt/'.length), env);
        return json({ ok: false, error: 'not found' }, 404);
      }
      return env.ASSETS.fetch(req);
    } catch (e) {
      console.error(e && e.stack || e);
      return json({ ok: false, error: '伺服器發生錯誤，請稍後再試' }, 500);
    }
  }
};
