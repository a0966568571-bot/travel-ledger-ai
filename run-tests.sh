#!/bin/bash
# 本機跑測試：用 macOS 內建的 JavaScriptCore，不需要安裝 node
cd "$(dirname "$0")"
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
fail=0
echo "── 分帳引擎單元測試 ─────────────────────"
$JSC tests/run.js || fail=1
grep -q . /dev/null
echo
echo "── 端點整合測試（模擬試算表）───────────"
$JSC tests/run-api.js || fail=1
echo
if $JSC tests/run.js | grep -q 'ALL PASS' && $JSC tests/run-api.js | grep -q 'ALL PASS'; then
  echo "✅ 全部通過"
else
  echo "❌ 有測試失敗"; exit 1
fi
