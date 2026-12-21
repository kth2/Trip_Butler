import { useState } from "react";
import { ago, money } from "../lib/format";
import { t, tn } from "../lib/i18n";
import { supabase } from "../lib/supabase";
import type { Alert } from "../lib/types";
import { Empty } from "./ui";

export function Alerts({ alerts, onChanged, autoDays }: { alerts: Alert[]; onChanged: () => void; autoDays?: number }) {
  const [showOld, setShowOld] = useState(false);
  const dismiss = async (id: string) => {
    await supabase().from("alerts").update({ dismissed_at: new Date().toISOString() }).eq("id", id);
    onChanged();
  };
  const open = alerts.filter((a) => !a.dismissed_at);
  const old = alerts.filter((a) => a.dismissed_at);
  if (alerts.length === 0) {
    return (
      <Empty title={t("No alerts yet")}>
        {t("When a watched route drops into its cheapest range, a Buy alert shows up here and on your phone.")}
      </Empty>
    );
  }
  const days = autoDays ?? 3;
  return (
    <div className="space-y-3">
      {open.length === 0 && <p className="hint">{t("No new alerts.")}</p>}
      {[...open, ...(showOld ? old : [])].map((a) => (
        <article key={a.id} className={`card ${a.dismissed_at ? "opacity-60" : ""}`}>
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-semibold">{a.title}</h2>
            <span className="hint shrink-0">{ago(a.created_at)}</span>
          </div>
          {a.body && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{a.body}</p>}
          <div className="mt-3 flex gap-2">
            {a.verify_url && (
              <a className="btn-primary flex-1" href={a.verify_url} target="_blank" rel="noreferrer">
                {a.price ? t("Check {price}", { price: money(a.price) }) : t("Check price")}
              </a>
            )}
            {!a.dismissed_at && (
              <button className="btn-ghost" onClick={() => dismiss(a.id)}>
                {t("Dismiss")}
              </button>
            )}
          </div>
        </article>
      ))}
      {old.length > 0 && (
        <button type="button" className="hint w-full py-2 underline" onClick={() => setShowOld(!showOld)}>
          {showOld ? t("Hide earlier alerts") : tn(old.length, "Show {n} earlier alert", "Show {n} earlier alerts")}
        </button>
      )}
      {days > 0 && <p className="hint text-center">{tn(days, "Alerts clear themselves after {n} day. Change this in Settings.", "Alerts clear themselves after {n} days. Change this in Settings.")}</p>}
    </div>
  );
}
