import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { t } from "../lib/i18n";

/** A panel that slides up from the bottom, within thumb reach. */
export function Sheet({ title, onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !panel.current) return;
      // Keep the keyboard inside the panel while it is open.
      const all = [...panel.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),input,select,textarea")];
      if (!all.length) return;
      const first = all[0];
      const last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button type="button" tabIndex={-1} aria-label={t("Close")} className="fade-in absolute inset-0 bg-slate-950/55" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="sheet-up relative max-h-[86vh] w-full max-w-xl overflow-auto rounded-t-3xl bg-white px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-3 outline-none dark:bg-slate-900"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
        {title && <h2 className="mb-3 text-lg font-bold leading-snug">{title}</h2>}
        {children}
      </div>
    </div>,
    document.body,
  );
}

function mount<T>(render: (done: (v: T) => void) => ReactNode): Promise<T> {
  return new Promise((resolve) => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    root.render(
      render((v) => {
        root.unmount();
        el.remove();
        resolve(v);
      }),
    );
  });
}

/** Ask before something that can't be taken back. */
export function askConfirm(o: { title: string; body?: string; yes: string; danger?: boolean }): Promise<boolean> {
  return mount<boolean>((done) => (
    <Sheet title={o.title} onClose={() => done(false)}>
      {o.body && <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">{o.body}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={() => done(false)}>
          {t("Cancel")}
        </button>
        <button className={o.danger ? "btn bg-red-700 text-white" : "btn-primary"} onClick={() => done(true)}>
          {o.yes}
        </button>
      </div>
    </Sheet>
  ));
}

function TextAsk({ o, done }: { o: TextQuestion; done: (v: string | null) => void }) {
  const [v, setV] = useState(o.value ?? "");
  return (
    <Sheet title={o.title} onClose={() => done(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          done(v);
        }}
      >
        {o.body && <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">{o.body}</p>}
        <div className="relative">
          {o.prefix && <span className="absolute left-4 top-1/2 -translate-y-1/2 font-semibold text-slate-500">{o.prefix}</span>}
          <input
            autoFocus
            className={`input ${o.prefix ? "pl-12 text-xl font-bold" : ""}`}
            aria-label={o.title}
            inputMode={o.numeric ? "decimal" : undefined}
            placeholder={o.placeholder}
            value={v}
            onChange={(e) => setV(e.target.value)}
          />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" className="btn-ghost" onClick={() => done(null)}>
            {t("Cancel")}
          </button>
          <button className="btn-primary">{o.yes}</button>
        </div>
      </form>
    </Sheet>
  );
}

interface TextQuestion {
  title: string;
  body?: string;
  yes: string;
  value?: string;
  placeholder?: string;
  prefix?: string;
  numeric?: boolean;
}

/** Ask for one line of text. Null when cancelled. */
export function askText(o: TextQuestion): Promise<string | null> {
  return mount<string | null>((done) => <TextAsk o={o} done={done} />);
}
