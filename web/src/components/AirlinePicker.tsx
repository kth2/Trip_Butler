import { t } from "../lib/i18n";
import { useState } from "react";
import { COMMON_AIRLINES, airlineName, searchAirlines } from "../lib/airlines";

/** Pick airlines by name or code. Picked ones show as chips you can remove. */
export function AirlinePicker({
  value,
  onChange,
  exclude = [],
  tone = "brand",
}: {
  value: string[];
  onChange: (codes: string[]) => void;
  /** Codes chosen in the other list, which can't be picked here too. */
  exclude?: string[];
  tone?: "brand" | "danger";
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const taken = new Set([...value, ...exclude]);
  const results = (q.trim() ? searchAirlines(q, 12) : COMMON_AIRLINES).filter((c) => !taken.has(c));
  const add = (c: string) => {
    onChange([...value, c]);
    setQ("");
  };
  const chip =
    tone === "danger"
      ? "bg-rose-50 text-rose-800 dark:bg-rose-950 dark:text-rose-200"
      : "bg-brand-50 text-brand-900 dark:bg-brand-900 dark:text-brand-100";

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {value.map((c) => (
            <button
              key={c}
              type="button"
              className={`rounded-full px-3 py-1 text-sm font-medium ${chip}`}
              onClick={() => onChange(value.filter((x) => x !== c))}
              aria-label={t("Remove {name}", { name: airlineName(c) })}
            >
              {airlineName(c)} <span className="opacity-60">({c})</span> ×
            </button>
          ))}
        </div>
      )}
      <input
        className="input"
        placeholder={t("Type an airline, e.g. AirAsia or MH")}
        value={q}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
      />
      {open && results.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {results.map((c) => (
            <button
              key={c}
              type="button"
              className="rounded-full border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
              onClick={() => add(c)}
            >
              + {airlineName(c)} <span className="hint">({c})</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Only AirAsia, Malaysia Airlines · Never Firefly", or null when there is no limit. */
export function airlineRuleText(only: string[] | null | undefined, blocked: string[] | null | undefined): string | null {
  const parts = [];
  if (only?.length) parts.push(t("Only {list}", { list: only.map(airlineName).join(", ") }));
  if (blocked?.length) parts.push(t("Never {list}", { list: blocked.map(airlineName).join(", ") }));
  return parts.length ? parts.join(" · ") : null;
}
