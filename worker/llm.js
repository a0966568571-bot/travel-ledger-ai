// llm.js — 模型供應商：前一個失敗（額度用完、連不上）就自動換下一個
//   1. Cloudflare Workers AI（平常用這個）
//   2. Gemini API     有設 GEMINI_API_KEY 才啟用
// 兩家都用同一種格式（OpenAI 的 choices），agent 不用知道背後是誰。
import { DEFAULT_MODEL } from './ai.js';

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

// 熱門模型常常回 503 忙線，所以多排幾個，一個不行就換下一個（lite 排第一：實測兩次都是它成功，3.8-flash 一次逾時、一次 503）
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite'];

async function postJson(url, headers, body, ms) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
export function providers(env) {
  const list = [{
    name: 'Cloudflare',
    run: (messages, tools) => env.AI.run(env.AI_MODEL || DEFAULT_MODEL, {
      // 關掉「思考」：真實收據測試時，思考會把輸出上限用完，還沒呼叫工具就被截斷
      messages, tools, max_tokens: 1600, temperature: 0, chat_template_kwargs: { enable_thinking: false }
    })
  }];
  if (env.GEMINI_API_KEY) {
    for (const model of GEMINI_MODELS) list.push({
      name: model,
      run: (messages, tools) => postJson(GEMINI_URL, { authorization: 'Bearer ' + env.GEMINI_API_KEY },
        { model, messages, tools, max_tokens: 4000, reasoning_effort: 'low' }, 25000)
    });
  }
  return list;
}

// 一次對話固定用同一家：第一家失敗才往下換，換了就不再回頭
export function makeLlm(env) {
  const list = providers(env);
  const errors = [];
  let i = 0;
  const llm = async (messages, tools) => {
    for (; i < list.length; i++) {
      try { return await list[i].run(messages, tools); }
      catch (e) { errors.push(list[i].name + '：' + String((e && e.message) || e)); console.error('AI 供應商失敗', errors[errors.length - 1]); }
    }
    throw new Error(errors.join('｜'));
  };
  llm.provider = () => (list[i] ? list[i].name : '');
  return llm;
}
