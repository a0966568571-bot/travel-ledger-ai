// 組裝：core/*.js + worker/runtime.js → worker/core.gen.js；web/*.html → public/index.html
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(root + p, 'utf8');

// runtime.js 重新宣告的函式（試算表版本），在 core 裡改名成 __gas_xxx，避免模組內重複宣告
const runtime = read('worker/runtime.js');
const overridden = [...runtime.matchAll(/^function (\w+)\(/gm)].map((m) => m[1]);
const strip = (src) => overridden.reduce((s, n) => s.replace(new RegExp('^function ' + n + '\\(', 'm'), 'function __gas_' + n + '('), src);
const core = ['core/Money.js', 'core/Split.js', 'core/Settle.js', 'core/Db.js', 'core/Api.js']
  .map((p) => `// ---------- ${p} ----------\n` + strip(read(p))).join('\n')
  + '\n// ---------- worker/runtime.js ----------\n' + runtime;
writeFileSync(root + 'worker/core.gen.js', '// 自動產生，請勿手改（node tools/build.mjs）\n' + core);

let html = read('web/index.html')
  .replace('<base target="_top">\n', '')
  .replace("<?!= include('styles') ?>", () => read('web/styles.html'))
  .replace("<?!= include('script') ?>", () => read('web/script.html'))
  .replace("<?!= include('ai') ?>", () => read('web/ai.html'));
if (html.includes('<?')) throw new Error('index.html 還有沒處理的 Apps Script 樣板標記');
mkdirSync(root + 'public', { recursive: true });
writeFileSync(root + 'public/index.html', html);
console.log('build ok:', 'worker/core.gen.js', core.length, 'bytes; public/index.html', html.length, 'bytes');
