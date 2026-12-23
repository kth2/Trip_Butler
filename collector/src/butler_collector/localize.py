"""Alert text in the language chosen in the app (preferences.language).

The value engine writes its reasons in English, and those are what is stored.
Push notifications and alert rows are turned into Chinese here when the app is
set to Chinese. The app has the same table (web/src/lib/reasons.ts) for
reasons it shows itself; keep the two in step.
"""

from __future__ import annotations

import re
from typing import Any

MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]

# (English pattern, Simplified, Traditional). Groups are numbered {1}, {2}…
REASONS: list[tuple[str, str, str]] = [
    (r"At or under your target of (\S+), so: Buy\.", "等于或低于你的目标价 {1}，所以：买。", "等於或低於你的目標價 {1}，所以：買。"),
    (r"Price is in (\S+), not MYR, so it can't be compared yet\.", "价格以 {1} 计，不是令吉，暂时无法比较。",
     "價格以 {1} 計，不是令吉，暫時無法比較。"),
    (r"First fare seen for (.+?) in (\w+ \d{4})\. History builds up with each check\.",
     "这是 {1}（{2}）首次看到的票价。每次查询都会积累价格历史。", "這是 {1}（{2}）首次看到的票價。每次查詢都會累積價格歷史。"),
    (r"(\S+) is cheaper than (\d+)% of (\d+) fares seen for (.+?) in (\w+ \d{4}) \(range (\S+) to (\S+)\)\.",
     "{1} 比 {4}（{5}）已见 {3} 个票价中的 {2}% 便宜（范围 {6} 至 {7}）。",
     "{1} 比 {4}（{5}）已見 {3} 個票價中的 {2}% 便宜（範圍 {6} 至 {7}）。"),
    (r"Only (\d+) fares so far; (\d+) needed before a verdict\.", "目前只有 {1} 个票价；需要 {2} 个才能给出建议。",
     "目前只有 {1} 個票價；需要 {2} 個才能給出建議。"),
    (r"Within your budget of (\S+)\.", "在你的预算 {1} 以内。", "在你的預算 {1} 以內。"),
    (r"Over your budget of (\S+)\.", "超出你的预算 {1}。", "超出你的預算 {1}。"),
    (r"In the cheapest (\d+)% seen, so: Buy\.", "属于已见最便宜的 {1}%，所以：买。", "屬於已見最便宜的 {1}%，所以：買。"),
    (r"Not in the cheapest (\d+)% yet, so: Wait\.", "还不在最便宜的 {1}% 之内，所以：等。", "還不在最便宜的 {1}% 之內，所以：等。"),
    (r"Below Google's usual (\S+) to (\S+) for these dates, so: Buy\.", "低于 Google 上这些日期平常的 {1} 至 {2}，所以：买。",
     "低於 Google 上這些日期平常的 {1} 至 {2}，所以：買。"),
    (r"Added (\S+) for checked bags \((\d+) x (\d+) traveller\(s\) x (\d+) flight\(s\) at (\S+)\)",
     "托运行李加 {1}（{2} 件 × {3} 位旅客 × {4} 段航班，每件 {5}）", "託運行李加 {1}（{2} 件 × {3} 位旅客 × {4} 段航班，每件 {5}）"),
    (r"Added (\S+) for (\d+) stop\(s\) \(Settings: cost of each stop\)", "转机 {2} 次加 {1}（设置：每次转机的代价）",
     "轉機 {2} 次加 {1}（設定：每次轉機的代價）"),
    (r"So this fare is compared as (\S+); you pay (\S+)", "所以此票价按 {1} 比较；你实际支付 {2}", "所以此票價按 {1} 比較；你實際支付 {2}"),
    (r"No exchange rate for (\S+) today, so it can't be compared yet\.", "今天没有 {1} 的汇率，暂时无法比较。",
     "今天沒有 {1} 的匯率，暫時無法比較。"),
    (r"(\S+) (\S+) total = (\S+) at (\S+)\.", "{1} {2} 总价 = {3}（汇率 {4}）。", "{1} {2} 總價 = {3}（匯率 {4}）。"),
    (r"Cheapest match: (.+), (\S+) a night, (\S+) for (\d+) nights\.", "最便宜的匹配：{1}，每晚 {2}，{4} 晚共 {3}。",
     "最便宜的符合：{1}，每晚 {2}，{4} 晚共 {3}。"),
    (r"Google says: (.+)\.", "Google 提示：{1}。", "Google 提示：{1}。"),
    (r"Within your limit of (\S+) a night\.", "在你每晚 {1} 的上限以内。", "在你每晚 {1} 的上限以內。"),
    (r"Over your limit of (\S+) a night\.", "超出你每晚 {1} 的上限。", "超出你每晚 {1} 的上限。"),
    (r"First check for this stay\. History builds up with each check\.", "这是此住宿的首次查询。每次查询都会积累价格历史。",
     "這是此住宿的首次查詢。每次查詢都會累積價格歷史。"),
    (r"Cheaper than (\d+)% of (\d+) earlier checks \(range (\S+) to (\S+)\)\.", "比之前 {2} 次查询中的 {1}% 便宜（范围 {3} 至 {4}）。",
     "比之前 {2} 次查詢中的 {1}% 便宜（範圍 {3} 至 {4}）。"),
    (r"Only (\d+) earlier checks; (\d+) needed before a verdict\.", "目前只有 {1} 次查询；需要 {2} 次才能给出建议。",
     "目前只有 {1} 次查詢；需要 {2} 次才能給出建議。"),
    (r"In the cheapest (\d+)% seen for this stay, so: Buy\.", "属于此住宿已见最便宜的 {1}%，所以：买。",
     "屬於此住宿已見最便宜的 {1}%，所以：買。"),
]
_COMPILED = [(re.compile(rf"^{p}$"), s, t) for p, s, t in REASONS]


def is_chinese(lang: str | None) -> bool:
    return lang in ("zh-Hans", "zh-Hant")


def month_zh(text: str) -> str:
    """'March 2027' -> '2027年3月'; anything else unchanged."""
    m = re.fullmatch(r"(\w+) (\d{4})", text)
    if m and m.group(1) in MONTHS:
        return f"{m.group(2)}年{MONTHS.index(m.group(1)) + 1}月"
    return text


def reason(text: str, lang: str | None) -> str:
    """One engine reason in the chosen language (unknown ones stay English)."""
    if not is_chinese(lang):
        return text
    for rx, hans, hant in _COMPILED:
        m = rx.match(text.strip())
        if m:
            out = hans if lang == "zh-Hans" else hant
            for i, g in enumerate(m.groups(), 1):
                out = out.replace(f"{{{i}}}", month_zh(g))
            return out
    return text


def dates(d1: str, d2: str | None, lang: str | None) -> str:
    if not is_chinese(lang):
        return d1 + (f" to {d2}" if d2 else "")
    return d1 + (f" 至 {d2}" if d2 else "")


def flight_title(target_hit: bool, route: str, price: str, name: str | None, lang: str | None) -> str:
    if lang == "zh-Hans":
        head = "目标价" if target_hit else "可以买"
    elif lang == "zh-Hant":
        head = "目標價" if target_hit else "可以買"
    else:
        head = "Target price" if target_hit else "Buy"
    sep = "：" if is_chinese(lang) else ": "
    return f"{head}{sep}{route} {price}" + (f" ({name})" if name else "")


def hotel_title(hotel: str, price: str, label: str, lang: str | None) -> str:
    head = {"zh-Hans": "可以买：", "zh-Hant": "可以買："}.get(lang or "", "Buy: ")
    return f"{head}{hotel} {price} ({label})"


def body(parts: list[str], reasons: list[str], lang: str | None) -> str:
    end = "。" if is_chinese(lang) else ". "
    head = "".join(f"{p}{end}" for p in parts if p)
    sep = "" if is_chinese(lang) else " "
    return (head + sep.join(reason(r, lang) for r in reasons)).strip()


def language(prefs: dict[str, Any] | None) -> str:
    v = (prefs or {}).get("language")
    return v if v in ("en", "zh-Hans", "zh-Hant") else "en"
