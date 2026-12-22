import type { ReactNode } from "react";
import { money } from "../lib/format";
import { t } from "../lib/i18n";
import type { Verdict } from "../lib/types";
import { Icon, type IconName } from "./icons";

/** What a verdict means for you, in a few words. */
export function verdictText(v: Verdict | null | undefined): string {
  if (v === "buy") return t("Good price now");
  if (v === "wait") return t("Worth waiting");
  return t("Still learning prices");
}

function confidenceText(c: string | null | undefined): string {
  if (c === "high") return t("Backed by plenty of past prices.");
  if (c === "medium") return t("Backed by a fair number of past prices.");
  return t("Based on only a few past prices so far.");
}

const VERDICT_STYLE: Record<Verdict, string> = {
  buy: "bg-mango-400 text-slate-950",
  wait: "bg-white text-slate-800 dark:bg-slate-800 dark:text-slate-100",
  not_enough_data: "bg-white text-slate-600 dark:bg-slate-800 dark:text-slate-300",
};

export function Pill({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold ${className}`}>{children}</span>;
}

export function VerdictBadge({ verdict, plain = false }: { verdict: Verdict | null; plain?: boolean }) {
  const v = verdict ?? "not_enough_data";
  return <Pill className={plain && v !== "buy" ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" : VERDICT_STYLE[v]}>{verdictText(v)}</Pill>;
}

/** Why the app says so, one tap away. */
export function Reasons({ reasons, confidence }: { reasons: string[]; confidence?: string | null }) {
  if (!reasons.length) return null;
  return (
    <details className="group mt-3">
      <summary className="link flex cursor-pointer list-none items-center gap-1 text-sm">
        {t("Why?")}
        <Icon name="down" className="h-4 w-4 transition group-open:rotate-180" />
      </summary>
      <div className="mt-2 space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
        {reasons.map((r, i) => (
          <p key={i}>{r}</p>
        ))}
        {confidence && <p className="hint">{confidenceText(confidence)}</p>}
      </div>
    </details>
  );
}

/** Where today's price sits between the lowest and highest seen. */
export function PriceGauge({ price, seen }: { price: number; seen: number[] }) {
  const all = [...seen, price];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  // A range needs a few days behind it before it says anything.
  if (seen.length < 4 || hi - lo < 1) return null;
  const at = ((price - lo) / (hi - lo)) * 100;
  return (
    <div role="img" aria-label={t("{price} now. Lowest seen {low}, highest seen {high}.", { price: money(price), low: money(lo), high: money(hi) })}>
      <div className="relative h-1.5 rounded-full bg-gradient-to-r from-brand-600 via-mango-400 to-red-400">
        <span
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-slate-900 shadow dark:border-slate-900 dark:bg-white"
          style={{ left: `clamp(8px, ${at}%, calc(100% - 8px))` }}
        />
      </div>
      <div className="hint mt-1.5 flex justify-between text-xs">
        <span>{t("Lowest {price}", { price: money(lo) })}</span>
        <span>{t("Highest {price}", { price: money(hi) })}</span>
      </div>
    </div>
  );
}

/** Airline initials on a tile, steady colour per airline. */
export function AirlineTile({ code }: { code: string | null | undefined }) {
  const c = (code ?? "").slice(0, 2).toUpperCase();
  const hues = ["bg-red-700", "bg-sky-800", "bg-indigo-800", "bg-amber-800", "bg-teal-800", "bg-fuchsia-900"];
  const n = [...c].reduce((a, x) => a * 31 + x.charCodeAt(0), 7);
  return (
    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[13px] font-bold text-white ${hues[n % hues.length]}`} aria-hidden>
      {c || <Icon name="plane" className="h-4 w-4" />}
    </span>
  );
}

/** A number you tap up and down. An empty value follows the default. */
export function Stepper({
  label,
  hint,
  value,
  fallback = 0,
  min = 0,
  max = 9,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  fallback?: number;
  min?: number;
  max?: number;
  onChange: (v: string) => void;
}) {
  const n = value === "" ? fallback : Number(value) || 0;
  const step = (by: number) => onChange(String(Math.min(max, Math.max(min, n + by))));
  const button = "flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-brand-700 active:bg-slate-200 disabled:opacity-35 dark:bg-slate-800 dark:text-brand-500";
  return (
    <div className="flex items-center gap-3 py-1.5" role="group" aria-label={label}>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium">{label}</div>
        {hint && <div className="hint">{hint}</div>}
      </div>
      <button type="button" className={button} disabled={n <= min} aria-label={t("Fewer")} onClick={() => step(-1)}>
        <Icon name="minus" />
      </button>
      <span className="w-6 text-center text-lg font-bold tabular-nums" aria-live="polite">
        {n}
      </span>
      <button type="button" className={button} disabled={n >= max} aria-label={t("More")} onClick={() => step(1)}>
        <Icon name="plus" />
      </button>
    </div>
  );
}

export function Toggle({ checked, onChange, children, hint }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-3">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{children}</span>
        {hint && <span className="hint block">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        className="relative h-7 w-12 shrink-0 rounded-full bg-slate-300 transition after:absolute after:left-0.5 after:top-0.5 after:h-6 after:w-6 after:rounded-full after:bg-white after:shadow after:transition after:content-[''] peer-checked:bg-brand-600 peer-checked:after:translate-x-5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-600 dark:bg-slate-700"
        aria-hidden
      />
    </label>
  );
}

export function Chip({ on, onClick, children, title }: { on: boolean; onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={`chip ${on ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-700 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"}`}
    >
      {children}
    </button>
  );
}

/** One tappable line: icon, what it does, and what it is set to. */
export function RowButton({
  icon,
  label,
  value,
  onClick,
  href,
  danger,
  disabled,
}: {
  icon: IconName;
  label: string;
  value?: string | null;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  const inside = (
    <>
      <Icon name={icon} className={`h-5 w-5 ${danger ? "text-red-700 dark:text-red-400" : "text-brand-700 dark:text-brand-500"}`} />
      <span className="min-w-0 flex-1">
        <span className={`block text-[15px] font-medium ${danger ? "text-red-700 dark:text-red-400" : ""}`}>{label}</span>
        {value && <span className="hint block truncate">{value}</span>}
      </span>
      {!danger && <Icon name="next" className="h-4 w-4 text-slate-400" />}
    </>
  );
  return href ? (
    <a className="row" href={href}>
      {inside}
    </a>
  ) : (
    <button type="button" className="row disabled:opacity-50" onClick={onClick} disabled={disabled}>
      {inside}
    </button>
  );
}

export function RowGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h2 className="mb-2 px-1 text-sm font-semibold text-slate-500 dark:text-slate-400">{title}</h2>}
      <div className="card divide-y divide-slate-100 overflow-hidden p-0 dark:divide-slate-800">{children}</div>
    </section>
  );
}

/** Grey shapes where the content will be, so the screen doesn't jump. */
export function Skeleton() {
  return (
    <div className="space-y-4 motion-safe:animate-pulse" role="status" aria-label={t("Loading")}>
      {[0, 1].map((i) => (
        <div key={i} className="card overflow-hidden p-0">
          <div className="h-40 bg-slate-200 dark:bg-slate-800" />
          <div className="space-y-2 p-4">
            <div className="h-6 w-1/3 rounded-lg bg-slate-200 dark:bg-slate-800" />
            <div className="h-4 w-2/3 rounded-lg bg-slate-100 dark:bg-slate-800" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The main button of a form, always within reach. */
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 bg-gradient-to-t from-slate-50 from-70% to-transparent px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-6 dark:from-slate-950">
      {children}
    </div>
  );
}

/** A titled group of buttons. A <label> would send taps on its title to the first button. */
export function ButtonGroup({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint mt-1.5 block">{hint}</span>}
    </div>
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
        <h2 className="text-lg font-bold">{title}</h2>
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

export function Empty({ title, icon, children }: { title: string; icon?: IconName; children?: ReactNode }) {
  return (
    <div className="card px-6 py-8 text-center">
      {icon && (
        <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-700 dark:bg-brand-900 dark:text-brand-100">
          <Icon name={icon} className="h-7 w-7" />
        </span>
      )}
      <p className="text-lg font-bold">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">{children}</div>}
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
    <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-800">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`rounded-xl px-2 py-2.5 text-sm font-semibold ${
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
        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-900 dark:text-brand-100">
          {t("Cheapest")}
        </span>
      )}
      {fastest && (
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {t("Fastest")}
        </span>
      )}
    </>
  );
}
