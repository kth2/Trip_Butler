// Makes src/i18n/zh-Hant.json (Traditional Chinese, Taiwan wording) from
// src/i18n/zh-Hans.json with OpenCC, then applies the hand fixes below.
// Run after changing zh-Hans.json:  node scripts/zh-hant.mjs
import { readFileSync, writeFileSync } from "node:fs";
import * as OpenCC from "opencc-js";

const dir = new URL("../src/i18n/", import.meta.url);
const hans = JSON.parse(readFileSync(new URL("zh-Hans.json", dir), "utf8"));
const toTw = OpenCC.Converter({ from: "cn", to: "twp" });

// Words OpenCC leaves in mainland usage, as Taiwan says them.
const FIXES = [
  ["令吉", "令吉"],
  ["账户", "帳戶"],
  ["帐户", "帳戶"],
  ["賬戶", "帳戶"],
  ["電郵", "電子郵件"],
  ["粘貼", "貼上"],
  ["鏈接", "連結"],
  ["登錄", "登入"],
  ["退出登入", "登出"],
  ["應用", "應用程式"],
  ["數據庫", "資料庫"],
  ["數據", "資料"],
  ["默認", "預設"],
  ["設置", "設定"],
  ["令牌", "權杖"],
  ["倉庫", "儲存庫"],
  ["運行", "執行"],
  ["加載", "載入"],
  ["點按", "點選"],
  ["主屏幕", "主畫面"],
  ["信息", "資訊"],
  ["網址", "網址"],
  ["視頻", "影片"],
  ["天后", "天後"],
  ["“", "「"],
  ["”", "」"],
];

const out = {};
for (const [en, zh] of Object.entries(hans)) {
  let v = toTw(zh);
  for (const [a, b] of FIXES) v = v.split(a).join(b);
  out[en] = v;
}
writeFileSync(new URL("zh-Hant.json", dir), `${JSON.stringify(out, null, 1)}\n`);
console.log(`zh-Hant.json: ${Object.keys(out).length} entries`);
