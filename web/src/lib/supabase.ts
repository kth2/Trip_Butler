import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL_KEY = "tb_supabase_url";
const ANON_KEY = "tb_supabase_anon_key";

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Connection details: baked in at build time, or typed once on this phone. */
export function connection(): { url: string; anonKey: string } | null {
  const url = import.meta.env.VITE_SUPABASE_URL || stored(URL_KEY);
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || stored(ANON_KEY);
  return url && anonKey ? { url, anonKey } : null;
}

export function saveConnection(url: string, anonKey: string): void {
  localStorage.setItem(URL_KEY, url.trim().replace(/\/+$/, ""));
  localStorage.setItem(ANON_KEY, anonKey.trim());
}

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!client) {
    const c = connection();
    if (!c) throw new Error("Not connected");
    client = createClient(c.url, c.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  }
  return client;
}

/** Throw on a Supabase error so callers can show it. */
export function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}
