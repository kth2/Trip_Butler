/** The app's language: English, Simplified Chinese or Traditional Chinese.
 *
 * Text in the code is written in English and passed through t(). The English
 * text is the key; the Chinese tables in src/i18n/ map it to Chinese.
 * Placeholders look like {name}. Anything without a translation falls back to
 * English, so a missing entry never breaks a screen.
 *
 * The choice is a user setting (Settings > Language), saved on this phone at
 * once and in the database so the collector can write alerts in it too.
 */
import { useSyncExternalStore } from "react";
import zhHans from "../i18n/zh-Hans.json";
import zhHant from "../i18n/zh-Hant.json";

export type Lang = "en" | "zh-Hans" | "zh-Hant";

export const LANGS: { value: Lang; label: string; hint: string }[] = [
  { value: "en", label: "English", hint: "English" },
  { value: "zh-Hans", label: "简体中文", hint: "Simplified Chinese (China, Malaysia, Singapore)" },
  { value: "zh-Hant", label: "繁體中文", hint: "Traditional Chinese (Taiwan, Hong Kong)" },
];

const TABLES: Record<Exclude<Lang, "en">, Record<string, string>> = { "zh-Hans": zhHans, "zh-Hant": zhHant };
const KEY = "trip-butler.lang";

export function isLang(v: unknown): v is Lang {
  return v === "en" || v === "zh-Hans" || v === "zh-Hant";
}

function stored(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : "en";
  } catch {
    return "en";
  }
}

let current: Lang = typeof localStorage === "undefined" ? "en" : stored();
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

export function isChinese(l: Lang = current): boolean {
  return l !== "en";
}

/** Switch language now; every screen redraws. */
export function setLang(l: Lang): void {
  if (!isLang(l) || l === current) return;
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* private mode: the choice still holds until the app closes */
  }
  if (typeof document !== "undefined") document.documentElement.lang = htmlLang(l);
  listeners.forEach((f) => f());
}

export function htmlLang(l: Lang = current): string {
  return l === "zh-Hans" ? "zh-CN" : l === "zh-Hant" ? "zh-TW" : "en";
}

/** Redraw a component when the language changes. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => current,
    () => current,
  );
}

export type Vars = Record<string, string | number | null | undefined>;

/** Fill {name} placeholders. */
export function fill(s: string, vars?: Vars): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? "") : m));
}

/** The text in the current language. `en` is the English text and the key. */
export function t(en: string, vars?: Vars, l: Lang = current): string {
  const s = l === "en" ? en : TABLES[l][en] ?? en;
  return fill(s, vars);
}

/** English or Chinese plural: t("{n} stop", …) for 1, t("{n} stops", …) otherwise. */
export function tn(n: number, one: string, many: string, vars?: Vars): string {
  return t(n === 1 ? one : many, { n, ...vars });
}

/** The locale for Intl number and date formatting. */
export function locale(): string {
  return current === "zh-Hans" ? "zh-CN" : current === "zh-Hant" ? "zh-TW" : "en-MY";
}

/** Marks English text for translation where it is stored before use (tables
 * built when the app loads). Pass the value through t() when showing it. */
export function tk(en: string): string {
  return en;
}

/** Words stored in the database and shown as they are (run status, confidence). */
export const STORED_WORDS = [tk("running"), tk("ok"), tk("partial"), tk("failed"), tk("skipped"), tk("low"), tk("medium"), tk("high")];
export const REQUEST_STATES = [tk("pending"), tk("done")];
