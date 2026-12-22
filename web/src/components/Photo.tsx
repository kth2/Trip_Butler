import { useEffect, useState, type ReactNode } from "react";
import { articlePhoto, articlePhotos, bundledPhoto, wikiTitle, type Photo } from "../lib/photos";
import { englishCityOf } from "../lib/names";
import { t } from "../lib/i18n";
import { Icon } from "./icons";

/** The photo for a destination: one that comes with the app, else Wikipedia's for the city. */
export function useCityPhoto(q: { code?: string | null; city?: string | null }): Photo | null {
  const city = q.city || englishCityOf(q.code);
  const ready = bundledPhoto({ code: q.code, city });
  const [found, setFound] = useState<{ city: string; photo: Photo | null } | null>(null);
  const look = !ready && city ? city : null;
  useEffect(() => {
    if (!look) return;
    let live = true;
    articlePhoto(look).then((photo) => live && setFound({ city: look, photo }));
    return () => {
      live = false;
    };
  }, [look]);
  return ready ?? (found && found.city === look ? found.photo : null);
}

/** Photos for the sights of a plan, by their Wikipedia link. */
export function usePlacePhotos(links: (string | null | undefined)[]): (link: string | null | undefined) => Photo | null {
  const titles = links.map(wikiTitle).filter((x): x is string => !!x);
  const [photos, setPhotos] = useState<Record<string, Photo>>({});
  const key = titles.join("|");
  useEffect(() => {
    let live = true;
    articlePhotos(titles, (title, p) => live && setPhotos((x) => ({ ...x, [title]: p })));
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (link) => photos[wikiTitle(link) ?? ""] ?? null;
}

/** A picture that fills its box; a plain panel with an icon when there is none or it fails to load. */
export function PhotoFill({
  photo,
  icon = "pin",
  eager = false,
  small = false,
  onFail,
}: {
  photo: { src: string; small?: string } | null;
  icon?: "pin" | "bed" | "plane";
  eager?: boolean;
  small?: boolean;
  onFail?: () => void;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!photo || failed === photo.src)
    return (
      <span className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-brand-600 to-brand-900 text-white/30">
        <Icon name={icon} className="h-1/3 max-h-12 w-1/3 max-w-12" />
      </span>
    );
  return (
    <img
      src={(small && photo.small) || photo.src}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => {
        setFailed(photo.src);
        onFail?.();
      }}
      className="absolute inset-0 h-full w-full object-cover"
    />
  );
}

export function PhotoCredit({ photo }: { photo: Photo | null }) {
  if (!photo?.page) return null;
  return (
    <a href={photo.page} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-[11px] text-white/80">
      <Icon name="camera" className="h-3.5 w-3.5" />
      <span className="truncate">
        {t(photo.place)}
        {photo.by ? ` · ${photo.by}` : ` · ${t("Wikipedia")}`}
        {photo.licence ? ` · ${photo.licence}` : ""}
      </span>
    </a>
  );
}

/** The top of a trip, hotel or plan screen: the destination, edge to edge. */
export function Hero({ photo, title, sub, badge }: { photo: Photo | null; title: string; sub?: ReactNode; badge?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="relative -mx-4 h-72 overflow-hidden">
      <PhotoFill photo={photo} eager onFail={() => setFailed(true)} />
      <div className="photo-shade absolute inset-0" />
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-slate-950/45 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 px-5 pb-10 text-white">
        {badge && <div className="mb-2">{badge}</div>}
        <h1 className="text-3xl font-bold leading-tight tracking-tight">{title}</h1>
        {sub && <p className="mt-1 text-[15px] text-white/90">{sub}</p>}
        <div className="mt-1.5">
          {!failed && <PhotoCredit photo={photo} />}
        </div>
      </div>
    </div>
  );
}
