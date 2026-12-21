import { useState } from "react";
import { LANGS, setLang, t, useLang } from "../lib/i18n";
import { saveConnection, supabase } from "../lib/supabase";
import { ErrorBox, Field } from "./ui";

function Shell({ children }: { children: React.ReactNode }) {
  const lang = useLang();
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-5">
      <div className="flex items-center gap-3">
        <img src="icons/icon-192.png" alt="" className="h-12 w-12 rounded-xl" />
        <div>
          <h1 className="text-2xl font-bold">Trip Butler</h1>
          <p className="hint">{t("Flight deals from Malaysia, checked against real price history.")}</p>
        </div>
      </div>
      <div className="card space-y-4">{children}</div>
      <div className="flex justify-center gap-3 text-sm">
        {LANGS.map((l) => (
          <button key={l.value} type="button" className={lang === l.value ? "font-semibold underline" : "text-slate-500"} onClick={() => setLang(l.value)}>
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
