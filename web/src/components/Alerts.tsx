import { ago, money } from "../lib/format";
import { supabase } from "../lib/supabase";
import type { Alert } from "../lib/types";
import { Empty } from "./ui";

export function Alerts({ alerts, onChanged }: { alerts: Alert[]; onChanged: () => void }) {
  const dismiss = async (id: string) => {
    await supabase().from("alerts").update({ dismissed_at: new Date().toISOString() }).eq("id", id);
    onChanged();
  };
  const open = alerts.filter((a) => !a.dismissed_at);
  const old = alerts.filter((a) => a.dismissed_at);
  if (alerts.length === 0) {
    return (
      <Empty title="No alerts yet">
        When a watched route drops into its cheapest range, a Buy alert shows up here and on your phone.
      </Empty>
    );
  }
  return (
    <div className="space-y-3">
      {[...open, ...old].map((a) => (
        <article key={a.id} className={`card ${a.dismissed_at ? "opacity-60" : ""}`}>
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-semibold">{a.title}</h2>
            <span className="hint shrink-0">{ago(a.created_at)}</span>
          </div>
          {a.body && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{a.body}</p>}
          <div className="mt-3 flex gap-2">
            {a.verify_url && (
              <a className="btn-primary flex-1" href={a.verify_url} target="_blank" rel="noreferrer">
                Check {a.price ? money(a.price) : "price"}
              </a>
            )}
            {!a.dismissed_at && (
              <button className="btn-ghost" onClick={() => dismiss(a.id)}>
                Dismiss
              </button>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
