/** The value engine's reasons (stored in English) in the chosen language.
 *
 * Same table as collector/src/butler_collector/localize.py; keep the two in step.
 */
import { getLang, type Lang } from "./i18n";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// [English pattern, Simplified, Traditional]. Groups are {1}, {2}…
const REASONS: [string, string, string][] = [
  ["At or under your target of (\\S+), so: Buy\\.", "等于或低于你的目标价 {1}，所以：买。", "等於或低於你的目標價 {1}，所以：買。"],
  ["Price is in (\\S+), not MYR, so it can't be compared yet\\.", "价格以 {1} 计，不是令吉，暂时无法比较。", "價格以 {1} 計，不是令吉，暫時無法比較。"],
  ["First fare seen for (.+?) in (\\w+ \\d{4})\\. History builds up with each check\\.", "这是 {1}（{2}）首次看到的票价。每次查询都会积累价格历史。", "這是 {1}（{2}）首次看到的票價。每次查詢都會累積價格歷史。"],
  ["(\\S+) is cheaper than (\\d+)% of (\\d+) fares seen for (.+?) in (\\w+ \\d{4}) \\(range (\\S+) to (\\S+)\\)\\.", "{1} 比 {4}（{5}）已见 {3} 个票价中的 {2}% 便宜（范围 {6} 至 {7}）。", "{1} 比 {4}（{5}）已見 {3} 個票價中的 {2}% 便宜（範圍 {6} 至 {7}）。"],
  ["Only (\\d+) fares so far; (\\d+) needed before a verdict\\.", "目前只有 {1} 个票价；需要 {2} 个才能给出建议。", "目前只有 {1} 個票價；需要 {2} 個才能給出建議。"],
  ["Within your budget of (\\S+)\\.", "在你的预算 {1} 以内。", "在你的預算 {1} 以內。"],
  ["Over your budget of (\\S+)\\.", "超出你的预算 {1}。", "超出你的預算 {1}。"],
  ["In the cheapest (\\d+)% seen, so: Buy\\.", "属于已见最便宜的 {1}%，所以：买。", "屬於已見最便宜的 {1}%，所以：買。"],
  ["Not in the cheapest (\\d+)% yet, so: Wait\\.", "还不在最便宜的 {1}% 之内，所以：等。", "還不在最便宜的 {1}% 之內，所以：等。"],
  ["Below Google's usual (\\S+) to (\\S+) for these dates, so: Buy\\.", "低于 Google 上这些日期平常的 {1} 至 {2}，所以：买。", "低於 Google 上這些日期平常的 {1} 至 {2}，所以：買。"],
  ["Added (\\S+) for checked bags \\((\\d+) x (\\d+) traveller\\(s\\) x (\\d+) flight\\(s\\) at (\\S+)\\)", "托运行李加 {1}（{2} 件 × {3} 位旅客 × {4} 段航班，每件 {5}）", "託運行李加 {1}（{2} 件 × {3} 位旅客 × {4} 段航班，每件 {5}）"],
  ["Added (\\S+) for (\\d+) stop\\(s\\) \\(Settings: cost of each stop\\)", "转机 {2} 次加 {1}（设置：每次转机的代价）", "轉機 {2} 次加 {1}（設定：每次轉機的代價）"],
  ["So this fare is compared as (\\S+); you pay (\\S+)", "所以此票价按 {1} 比较；你实际支付 {2}", "所以此票價按 {1} 比較；你實際支付 {2}"],
  ["No exchange rate for (\\S+) today, so it can't be compared yet\\.", "今天没有 {1} 的汇率，暂时无法比较。", "今天沒有 {1} 的匯率，暫時無法比較。"],
  ["(\\S+) (\\S+) total = (\\S+) at (\\S+)\\.", "{1} {2} 总价 = {3}（汇率 {4}）。", "{1} {2} 總價 = {3}（匯率 {4}）。"],
  ["Cheapest match: (.+), (\\S+) a night, (\\S+) for (\\d+) nights\\.", "最便宜的匹配：{1}，每晚 {2}，{4} 晚共 {3}。", "最便宜的符合：{1}，每晚 {2}，{4} 晚共 {3}。"],
  ["Google says: (.+)\\.", "Google 提示：{1}。", "Google 提示：{1}。"],
  ["Within your limit of (\\S+) a night\\.", "在你每晚 {1} 的上限以内。", "在你每晚 {1} 的上限以內。"],
  ["Over your limit of (\\S+) a night\\.", "超出你每晚 {1} 的上限。", "超出你每晚 {1} 的上限。"],
  ["First check for this stay\\. History builds up with each check\\.", "这是此住宿的首次查询。每次查询都会积累价格历史。", "這是此住宿的首次查詢。每次查詢都會累積價格歷史。"],
  ["Cheaper than (\\d+)% of (\\d+) earlier checks \\(range (\\S+) to (\\S+)\\)\\.", "比之前 {2} 次查询中的 {1}% 便宜（范围 {3} 至 {4}）。", "比之前 {2} 次查詢中的 {1}% 便宜（範圍 {3} 至 {4}）。"],
  ["Only (\\d+) earlier checks; (\\d+) needed before a verdict\\.", "目前只有 {1} 次查询；需要 {2} 次才能给出建议。", "目前只有 {1} 次查詢；需要 {2} 次才能給出建議。"],
  ["In the cheapest (\\d+)% seen for this stay, so: Buy\\.", "属于此住宿已见最便宜的 {1}%，所以：买。", "屬於此住宿已見最便宜的 {1}%，所以：買。"],
];
const COMPILED = REASONS.map(([p, s, t]) => [new RegExp(`^${p}$`), s, t] as const);

function monthZh(text: string): string {
  const m = text.match(/^(\w+) (\d{4})$/);
  const i = m ? MONTHS.indexOf(m[1]) : -1;
  return m && i >= 0 ? `${m[2]}年${i + 1}月` : text;
}

/** One reason in the chosen language; one the table doesn't know stays in English. */
export function reasonText(text: string, lang: Lang = getLang()): string {
  if (lang === "en") return text;
  for (const [rx, hans, hant] of COMPILED) {
    const m = text.trim().match(rx);
    if (!m) continue;
    let out = lang === "zh-Hans" ? hans : hant;
    m.slice(1).forEach((g, i) => (out = out.split(`{${i + 1}}`).join(monthZh(g))));
    return out;
  }
  return text;
}
