#!/bin/bash
# 產生 MCP 金鑰 → 存成 Cloudflare secret → 接到這台電腦的 Claude Code。重跑就會換新金鑰。
set -euo pipefail
cd "$(dirname "$0")/.."
TOKEN=$(openssl rand -hex 24)
printf '%s' "$TOKEN" | npx wrangler secret put MCP_TOKEN
claude mcp remove travel-ledger --scope user >/dev/null 2>&1 || true
claude mcp add --transport http --scope user travel-ledger https://travel-ledger.a0966568571.workers.dev/api/mcp --header "Authorization: Bearer $TOKEN" >/dev/null
echo "完成。金鑰沒有顯示在畫面上，存在 Cloudflare 和 Claude Code 的設定裡。"
