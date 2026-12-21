import type { ReactNode } from "react";
import { t } from "../lib/i18n";
import type { Verdict } from "../lib/types";

export function VerdictBadge({ verdict, confidence }: { verdict: Verdict | null; confidence?: string | null }) {
  const map: Record<string, [string, string]> = {
    buy: [t("Buy"), "bg-emerald-100 text-emerald-800 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900"],
    wait: [t("Wait"), "bg-amber-100 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900"],
    not_enough_data: [t("Not enough data"), "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700"],
  };
  const [label, cls] = map[verdict ?? "not_enough_data"];
  return (
    <span className={`chip ${cls} py-1 text-xs`}>
      {label}
      {confidence && verdict !== "not_enough_data" ? ` · ${t(confidence)}` : ""}
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint mt-1 block">{hint}</span>}
    </label>
  );
}

export function Section({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="card space-y-4">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {note && <p className="hint mt-0.5">{note}</p>}
      </div>
      {children}
    </section>
  );
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
      {error}
    </p>
  );
}

export function Spinner({ label = t("Loading") }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" />
      {label}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card text-center">
      <p className="font-semibold">{title}</p>
      {children && <div className="hint mt-1 text-sm">{children}</div>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-2 py-2 text-sm font-medium ${
            value === o.value ? "bg-white shadow-sm dark:bg-slate-950" : "text-slate-600 dark:text-slate-400"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** "Cheapest" / "Fastest" marks on a stop choice. */
export function ChoiceTags({ cheapest, fastest }: { cheapest: boolean; fastest: boolean }) {
  return (
    <>
      {cheapest && (
        <span className="chip bg-emerald-100 py-0.5 text-[11px] text-emerald-800 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900">
          {t("Cheapest")}
        </span>
      )}
      {fastest && (
        <span className="chip bg-sky-100 py-0.5 text-[11px] text-sky-800 ring-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:ring-sky-900">
          {t("Fastest")}
        </span>
      )}
    </>
  );
}
