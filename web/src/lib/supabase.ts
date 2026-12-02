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

/** Accept the project URL however it was copied (trailing slash, /rest/v1 suffix). */
export function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").replace(/\/(rest|auth)\/v1$/, "").replace(/\/+$/, "");
}

/** Connection details: baked in at build time, or typed once on this phone. */
export function connection(): { url: string; anonKey: string } | null {
  const url = import.meta.env.VITE_SUPABASE_URL || stored(URL_KEY);
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || stored(ANON_KEY);
  return url && anonKey ? { url: normalizeUrl(url), anonKey: anonKey.trim() } : null;
}

export function saveConnection(url: string, anonKey: string): void {
  localStorage.setItem(URL_KEY, normalizeUrl(url));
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
