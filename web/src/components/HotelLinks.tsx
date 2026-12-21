import { t } from "../lib/i18n";
import { useState } from "react";
import { bookingLinks, cleanUrl, nameKey, officialSiteSearch, type StaySearch } from "../lib/booking";
import { must, supabase } from "../lib/supabase";
import type { HotelProfile, Preferences } from "../lib/types";
import { ErrorBox } from "./ui";

/** Save what you know about one hotel (official site, shortlist, map position). */
export async function saveProfile(hotel: string, city: string, fields: Partial<HotelProfile>): Promise<void> {
  must(
    await supabase()
      .from("hotel_profiles")
      .upsert(
        { name_key: nameKey(hotel), hotel_name: hotel, city, ...fields, updated_at: new Date().toISOString() },
        { onConflict: "name_key" },
      ),
  );
}

export function findProfile(profiles: HotelProfile[], hotel: string | null | undefined): HotelProfile | undefined {
  if (!hotel) return undefined;
  const k = nameKey(hotel);
  return profiles.find((p) => p.name_key === k);
}

/** Book or compare one hotel (or a whole city when hotel is empty) on every booking site, plus its own website. */
export function HotelLinks({
  stay,
  prefs,
  profile,
  officialFromGoogle,
  onChanged,
}: {
  stay: StaySearch;
  prefs: Preferences | null;
  profile: HotelProfile | undefined;
  /** The hotel's own seller row on Google, when Google shows one. */
  officialFromGoogle?: { url: string | null; price: string } | null;
  onChanged: () => void;
}) {
  const hotel = stay.hotel?.trim() || "";
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(profile?.official_url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const links = bookingLinks(prefs?.booking_sites, stay);

  const save = async (fields: Partial<HotelProfile>) => {
    setBusy(true);
    setError(null);
    try {
      await saveProfile(hotel, stay.city, fields);
      setEditing(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveUrl = () => {
    if (!url.trim()) return save({ official_url: null });
    const clean = cleanUrl(url);
    if (!clean) return setError(t("That doesn't look like a web address."));
    return save({ official_url: clean });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {links.map((l) => (
          <a key={l.name} className="chip bg-white ring-slate-200 dark:bg-slate-900 dark:ring-slate-700" href={l.url} target="_blank" rel="noreferrer">
            {l.name} ↗
          </a>
        ))}
      </div>
      {hotel && (
        <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{t("Official website")}</span>
            <button
              className={`chip py-1 text-xs ${profile?.shortlisted ? "bg-amber-100 text-amber-900 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-900" : "ring-slate-200 dark:ring-slate-700"}`}
              disabled={busy}
              onClick={() => save({ shortlisted: !profile?.shortlisted })}
            >
              {profile?.shortlisted ? `★ ${t("Shortlisted")}` : `☆ ${t("Shortlist")}`}
            </button>
          </div>
          {officialFromGoogle?.url && (
            <a className="mt-1 block underline" href={officialFromGoogle.url} target="_blank" rel="noreferrer">
              {t("The hotel sells it on Google for {price}", { price: officialFromGoogle.price })} ↗
            </a>
          )}
          {editing ? (
            <div className="mt-2 flex gap-2">
              <input
                className="input"
                inputMode="url"
                placeholder={t("Paste the hotel's booking page")}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <button className="btn-primary px-4" onClick={saveUrl} disabled={busy}>
                {t("Save")}
              </button>
            </div>
          ) : profile?.official_url ? (
            <div className="mt-1 flex items-center justify-between gap-2">
              <a className="truncate underline" href={profile.official_url} target="_blank" rel="noreferrer">
                {profile.official_url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")} ↗
              </a>
              <button className="hint shrink-0 underline" onClick={() => { setUrl(profile?.official_url ?? ""); setEditing(true); }}>
                {t("Change")}
              </button>
            </div>
          ) : (
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <a className="underline" href={officialSiteSearch(hotel, stay.city)} target="_blank" rel="noreferrer">
                {t("Find official site ↗")}
              </a>
              <button className="underline" onClick={() => { setUrl(profile?.official_url ?? ""); setEditing(true); }}>
                {t("Save its link")}
              </button>
            </div>
          )}
          <p className="hint mt-1">{t("Hotels often have their best rate or free cancellation on their own site. Add the price you see there below to compare.")}</p>
        </div>
      )}
      <ErrorBox error={error} />
    </div>
  );
}
