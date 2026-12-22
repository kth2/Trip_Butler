import { useState } from "react";
import { ago, money } from "../lib/format";
import { t, tn } from "../lib/i18n";
import { supabase } from "../lib/supabase";
import type { Alert, Watch } from "../lib/types";
import { tripTitle } from "../lib/trip";
import { PhotoFill, useCityPhoto } from "./Photo";
import { Empty } from "./ui";

export function Alerts({ alerts, watches, onChanged, autoDays }: { alerts: Alert[]; watches: Watch[]; onChanged: () => void; autoDays?: number }) {
  const [showOld, setShowOld] = useState(false);
  const dismiss = async (id: string) => {
    await supabase().from("alerts").update({ dismissed_at: new Date().toISOString() }).eq("id", id);
    onChanged();
  };
  const open = alerts.filter((a) => !a.dismissed_at);
  const old = alerts.filter((a) => a.dismissed_at);
  if (alerts.length === 0) {
    return (
      <Empty icon="bell" title={t("Nothing to tell you yet")}>
        {t("When a fare drops to a good price, I tell you here and on your phone.")}
      </Empty>
    );
  }
  const days = autoDays ?? 3;
  return (
    <div className="space-y-3">
      {open.length === 0 && <p className="px-1 text-[15px] text-slate-600 dark:text-slate-300">{t("You're all caught up.")}</p>}
      {[...open, ...(showOld ? old : [])].map((a) => (
        <AlertCard key={a.id} a={a} watch={watches.find((w) => w.id === a.watch_id)} onDismiss={() => dismiss(a.id)} />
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

function AlertCard({ a, watch, onDismiss }: { a: Alert; watch: Watch | undefined; onDismiss: () => void }) {
  const photo = useCityPhoto({ code: watch?.destination });
  const head = (
    <>
      <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl">
        <PhotoFill photo={photo} icon={watch ? "pin" : "bed"} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="hint block">
          {watch ? `${tripTitle(watch)} · ` : ""}
          {ago(a.created_at)}
        </span>
        <span className="block font-bold leading-snug">{a.title}</span>
      </span>
    </>
  );
  return (
    <article className={`card ${a.dismissed_at ? "opacity-60" : ""}`}>
      {watch ? (
        <a className="flex items-center gap-3" href={`#/watch/${watch.id}`}>
          {head}
        </a>
      ) : (
        <div className="flex items-center gap-3">{head}</div>
      )}
      {a.body && <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{a.body}</p>}
      <div className="mt-3 flex gap-2">
        {a.verify_url && (
          <a className="btn-primary flex-1" href={a.verify_url} target="_blank" rel="noreferrer">
            {a.price ? t("Check {price}", { price: money(a.price) }) : t("Check price")}
          </a>
        )}
        {!a.dismissed_at && (
          <button className="btn-ghost" onClick={onDismiss}>
            {t("Got it")}
          </button>
        )}
      </div>
    </article>
  );
}
