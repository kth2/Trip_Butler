import { useState } from "react";
import { LANGS, setLang, t, useLang } from "../lib/i18n";
import { saveConnection, supabase } from "../lib/supabase";
import { bundledPhoto } from "../lib/photos";
import { PhotoFill } from "./Photo";
import { ErrorBox, Field } from "./ui";

function Shell({ children }: { children: React.ReactNode }) {
  const lang = useLang();
  const photo = bundledPhoto({ code: "DPS" });
  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col">
      <div className="relative h-[42vh] min-h-64">
        <PhotoFill photo={photo} eager />
        <div className="photo-shade absolute inset-0" />
        <div className="absolute inset-x-6 bottom-12 text-white">
          <h1 className="text-4xl font-bold tracking-tight">Trip Butler</h1>
          <p className="mt-1.5 max-w-xs text-[15px] text-white/90">{t("I watch fares for you, and tell you when it's time to go.")}</p>
        </div>
      </div>
      <div className="card relative mx-4 -mt-6 space-y-4 p-5">{children}</div>
      <div className="mt-auto flex justify-center gap-2 p-5 text-sm">
        {LANGS.map((l) => (
          <button
            key={l.value}
            type="button"
            aria-pressed={lang === l.value}
            className={`rounded-full px-3 py-2 ${lang === l.value ? "font-bold text-brand-700 dark:text-brand-500" : "text-slate-500"}`}
            onClick={() => setLang(l.value)}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Shown only if the app was built without the Supabase address. */
export function Connect({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  return (
    <Shell>
      <p className="text-sm">{t("Connect this phone to your Supabase project. You only do this once.")}</p>
      <Field label={t("Project URL")} hint={t("Supabase > Project Settings > API > Project URL")}>
        <input className="input" placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} />
      </Field>
      <Field label={t("anon public key")} hint={t("Same page, the key labelled anon / public")}>
        <input className="input" value={key} onChange={(e) => setKey(e.target.value)} />
      </Field>
      <button
        className="btn-primary w-full"
        disabled={!url.startsWith("https://") || key.length < 20}
        onClick={() => {
          saveConnection(url, key);
          onDone();
        }}
      >
        {t("Connect")}
      </button>
    </Shell>
  );
}

export function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
    if (error) setError(error.message === "Invalid login credentials" ? t("Wrong email or password.") : error.message);
    setBusy(false);
  };
  return (
    <Shell>
      <form className="space-y-4" onSubmit={submit}>
        <Field label={t("Email")}>
          <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t("Password")}>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorBox error={error} />
        <button className="btn-primary w-full" disabled={busy || !email || !password}>
          {busy ? t("Signing in…") : t("Sign in")}
        </button>
        <p className="hint">{t("Use the account you added in Supabase under Authentication > Users.")}</p>
      </form>
    </Shell>
  );
}

export function NotOwner({ onSignOut }: { onSignOut: () => void }) {
  return (
    <Shell>
      <p className="text-sm">{t("This Trip Butler already belongs to another account, so this one can't see anything.")}</p>
      <button className="btn-ghost w-full" onClick={onSignOut}>
        {t("Sign out")}
      </button>
    </Shell>
  );
}
