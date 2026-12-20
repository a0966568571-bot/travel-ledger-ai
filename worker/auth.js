// auth.js — 通行碼登入：驗證成功後發 HttpOnly cookie，之後的 API 與收據圖片都檢查它
const COOKIE = 'tl_auth';
const enc = new TextEncoder();

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function readCookie(req) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)tl_auth=([a-f0-9]{64})/);
  return m ? m[1] : '';
}

export async function isAuthed(req, env) {
  if (!env.APP_PASSCODE) return true;          // 沒設通行碼＝本機開發模式
  return safeEqual(readCookie(req), await hmac(env.APP_PASSCODE, 'travel-ledger-v1'));
}

export async function login(req, env) {
  const body = await req.json().catch(() => ({}));
  const pass = String(body.passcode || '');
  if (!env.APP_PASSCODE || !safeEqual(await hmac('cmp', pass), await hmac('cmp', env.APP_PASSCODE))) {
    await new Promise((r) => setTimeout(r, 800));   // 拖慢暴力猜測
    return new Response(JSON.stringify({ ok: false, error: '通行碼不正確' }), { status: 401, headers: { 'content-type': 'application/json' } });
  }
  const token = await hmac(env.APP_PASSCODE, 'travel-ledger-v1');
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return new Response(JSON.stringify({ ok: true }), {
    headers: { 'content-type': 'application/json',
      'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=15552000${secure}` }
  });
}
