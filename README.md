# ✈️ 旅帳本：會看收據的旅遊記帳 App

出國時記帳最麻煩的地方是**兩種幣別**：刷卡的錢最後是台幣（刷卡通知已含海外手續費），現金卻是日圓。
我原本自己寫了一個分帳 App，但每筆都要手動選幣別、填金額、選分攤的人，在餐廳門口很難好好記。

這個版本加了一個 **AI 記帳助理**：用一句話、貼一段刷卡簡訊、或拍一張收據，AI 會整理成記帳草稿，我按「存這筆」才會真的記進去。

線上版：`https://travel-ledger.a0966568571.workers.dev`（需要通行碼）

## 七個問題

| 問題 | 回答 |
|---|---|
| 我要解決什麼問題？ | 出國時台幣（刷卡）和外幣（現金）混著記帳很麻煩，常常拖到回國才補，結果記不起來 |
| 給誰用？ | 跟朋友出國、要記帳也要分帳的人（我自己就是使用者） |
| 我要做什麼東西？ | 手機用的記帳＋分帳網頁 App，可以加到主畫面 |
| AI 做什麼？ | 看懂一句話、刷卡簡訊、收據照片 → 產生記帳草稿；也能回答「我日圓現金花了多少」 |
| AI 用什麼工具？ | 兩個工具：`draft_expense`（產生草稿，不會存檔）、`query_ledger`（唯讀查帳） |
| 怎麼確認它有用？ | 142 個自動測試＋15 句 AI 評測集（最近一次 15/15）＋真實收據實測 |
| 最後 Demo 什麼？ | 現場說一句話、貼一則刷卡簡訊、拍一張收據，看它記帳；再問它花了多少；最後示範它擋下惡意指令 |

## 架構

```
使用者（手機瀏覽器）
   ↓
前端：public/index.html（手帳＋登機證風格）
   ↓  fetch /api/rpc、/api/ai
Cloudflare Worker（worker/index.js）
   ├─ 通行碼登入（HttpOnly cookie）
   ├─ /api/rpc → 原本的分帳核心（core/*.js，整數金額、largest remainder 分攤）
   └─ /api/ai  → AI agent（worker/ai.js）
                   ↓
                Workers AI：Qwen 3.8 27B（工具呼叫＋讀圖）
                   ↓ tool calls
                draft_expense ／ query_ledger
   └─ /api/mcp → 唯讀 MCP server（worker/mcp.js）← Claude Code
   ↓
Cloudflare D1（SQLite）：旅程、成員、支出、分攤、收據照片
```

## AI 的設計：AI 負責看懂，程式負責算錢

1. **Context**：每次呼叫都把這趟旅程的成員、外幣匯率、分類、今天日期放進 system prompt，模型才知道「小美」是誰、「日圓」要換成多少台幣。
2. **Tool calling**：模型只能呼叫兩個工具，沒有刪除、修改的工具。就算被騙，也做不了壞事。
3. **程式檢查草稿**（`normalizeDraft`）：幣別要合法、成員要存在、分類不對就用關鍵字猜、刷卡卻是外幣會出警告。測試時發現模型常把「我跟小美平分」的「我」漏掉，所以程式會把付款人補回去。
4. **人在迴圈裡**：草稿要我按「存這筆」才寫入，寫入走原本有 111 個測試保護的 `apiSaveExpense`。
5. **只有草稿就不再問第二次模型**：省一半的時間和免費額度。
6. **收據自我檢查**：程式把品項加總跟合計比對，差超過 15% 就退回請模型重讀一次，還是不對就在草稿上警告。

## 這學期用到的技術

| 技術 | 用在哪 |
|---|---|
| Claude Code（開發 agent） | 整個專案從 Google Apps Script 搬到 Cloudflare 都是用 Claude Code 做的 |
| Prompt／Context Engineering | `systemPrompt()` 帶入旅程背景、記帳規則、安全規則 |
| Agent＋Tool calling | `runAgent()` 最多 4 步的工具呼叫迴圈 |
| MCP | 自己做的唯讀 MCP server，讓 Claude Code 也能查這本帳（見下面） |
| Testing | jsc 跑的 111 個舊測試＋node:test 31 個新測試＋AI 評測集 |
| Security | 通行碼＋HttpOnly cookie、沒設通行碼線上一律擋、prompt injection 防護、CSV 公式注入防護、SQL 欄位白名單 |
| CI | GitHub Actions 每次 push 自動跑全部測試 |

## MCP server：讓 Claude 也能查帳

`/api/mcp` 是 Streamable HTTP 的 MCP server，只有兩個唯讀工具：

- `list_trips`：列出旅程
- `query_ledger`：查某趟旅程的帳，跟 App 內的 AI 共用同一份工具定義和計算程式，所以數字會一致

沒有任何寫入工具。它用獨立的 `MCP_TOKEN`，跟 App 的通行碼分開，沒帶或帶錯一律回 401。

```bash
./tools/connect-mcp.sh                     # 產生金鑰、存到 Cloudflare、接上 Claude Code（重跑就換新金鑰）
```

接好後開新對話問：「用 travel-ledger 查：大阪五天的日圓現金我花了多少？」

## 測試

```bash
npm test                                   # 全部：舊的 111 個＋新的 31 個
node eval/run-eval.mjs <tripId>            # AI 評測（會用掉免費額度，要先開 npx wrangler dev）
```

AI 評測最新結果在 [eval/last-result.md](eval/last-result.md)。

### 一次真實的失敗

第一次拿真的唐吉訶德收據測試，三次全部失敗，都回「我沒看懂」。找到兩個原因：模型的「思考」把輸出上限用完，還沒呼叫工具就被截斷；而且我寫的「刷卡一律記台幣」跟日圓收據互相矛盾。
關掉思考、改寫規則後讀得出來了，但有一次把合計 25,714 讀成 14,849，而且沒有任何警告。所以才加上面的收據自我檢查。修正後同一張收據連續 4 次都正確，但品項的翻譯還是會有錯，存檔前一定要人看過。

## 部署

```bash
npm install
npx wrangler login
npx wrangler d1 migrations apply travel-ledger-db --remote
npx wrangler deploy
npx wrangler secret put APP_PASSCODE       # 設定通行碼（自己輸入，不會進 git）
```

## 限制與取捨

- **免費額度**：Workers AI 每天 10,000 neurons，一張收據約 260，文字記帳少很多。用完會顯示「先手動記帳」，不會扣錢。有設定 `GEMINI_API_KEY` 的話會自動改用 Gemini 當備援。
- **速度**：文字約 1～6 秒，收據照片約 12～40 秒，畫面上有等待動畫。
- **Gemini 只當備援**：主要用 Cloudflare 自己的模型，資料庫和 AI 放在同一個平台比較單純。Demo 當天我把免費額度測完了，才加上 Gemini 自動接手。
- **通行碼是共用的**：適合一小群朋友，不是正式的多帳號系統。
- **收據照片存在 D1**：壓縮到長邊 1400px，一張約幾百 KB。

## 檔案

```
core/        分帳核心（從舊版 Apps Script 原封不動搬來）
worker/      Cloudflare Worker：index.js 路由、runtime.js 取代試算表、d1.js、auth.js、ai.js、llm.js 模型備援、mcp.js
web/         前端原始檔（build 後組成 public/index.html）
migrations/  D1 資料表
tests/       jsc 舊測試、tests/node 新測試
eval/        AI 評測集與結果
tools/       build.mjs、connect-mcp.sh
```
