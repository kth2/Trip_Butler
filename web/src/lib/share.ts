/** A day plan as something to send to friends: a PDF or plain text. */
import { t } from "./i18n";
import { makePdf, type PdfLink, type PdfPage } from "./pdf";
import type { Photo } from "./photos";

export interface ShareStop {
  /** "Morning", when it differs from the stop before. */
  slot: string | null;
  name: string;
  /** Small lines under the name. */
  lines: string[];
  note: string | null;
  url: string;
  photo: Photo | null;
}

export interface ShareDay {
  title: string;
  sub: string;
  /** Flight times that shape the day. */
  flight: string | null;
  route: string | null;
  /** Shown when there are no stops. */
  empty: string;
  stops: ShareStop[];
}

/** Everything in the words of the chosen language, ready to print. */
export interface ShareDoc {
  title: string;
  sub: string;
  photo: Photo | null;
  hotel: { name: string; url: string } | null;
  days: ShareDay[];
}

/** Short enough for a text message: no links, one line a stop. */
export function planText(doc: ShareDoc): string {
  const out = [doc.title, doc.sub];
  if (doc.hotel) out.push(t("Stay: {name}", { name: doc.hotel.name }));
  for (const d of doc.days) {
    out.push("", `${d.title} · ${d.sub}`);
    if (d.flight) out.push(d.flight);
    if (!d.stops.length) out.push(d.empty);
    for (const s of d.stops) {
      if (s.slot) out.push(s.slot);
      out.push(`- ${s.name}${s.note ? ` (${s.note})` : ""}`);
    }
  }
  return out.join("\n");
}

/** A file name every phone accepts. */
export function pdfName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `${clean || "Trip"}.pdf`;
}

// Chinese breaks between any two characters, other text between words.
// Closing punctuation stays with what it follows.
const PIECES = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef][、。，．：；！？）」』》】]*|[^\s\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]+|\s+/g;

/** Break text into lines no wider than `max`; past `limit` lines it ends in "…". */
export function wrapText(text: string, max: number, width: (s: string) => number, limit = Infinity): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const piece of para.match(PIECES) ?? []) {
      if (width(line + piece.trimEnd()) <= max) {
        line += piece;
        continue;
      }
      if (line.trim()) lines.push(line.trimEnd());
      line = piece.trimStart();
      // A word longer than the line, such as a link.
      while (width(line) > max) {
        const chars = [...line];
        let n = chars.length - 1;
        while (n > 1 && width(chars.slice(0, n).join("")) > max) n--;
        lines.push(chars.slice(0, n).join(""));
        line = chars.slice(n).join("");
        if (n < 1 || !line) break;
      }
    }
    if (line.trim()) lines.push(line.trimEnd());
  }
  if (lines.length <= limit) return lines;
  const kept = lines.slice(0, limit);
  let last = [...kept[limit - 1]];
  while (last.length && width(`${last.join("")}…`) > max) last = last.slice(0, -1);
  kept[limit - 1] = `${last.join("")}…`;
  return kept;
}

/** A picture that may be drawn and saved; null when it can't be had in time. */
function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const end = (v: HTMLImageElement | null) => {
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => end(null), 8000);
    // Without this the browser refuses to save a canvas holding another site's photo.
    img.crossOrigin = "anonymous";
    img.onload = () => end(img);
    img.onerror = () => end(null);
    img.src = src;
  });
}

// A5: large enough to read on a phone without zooming, and it prints well.
const W = 420;
const H = 595;
const SCALE = 2.6;
const M = 28;
const BOTTOM = H - 34;
const HERO = 170;
const THUMB = 52;
const FONT = '"Figtree Variable", "PingFang SC", "Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif';
const INK = "#18211e";
const GREY = "#5c6c66";
const GREEN = "#0c6352";

/** Draw the plan and save it as a PDF. */
export async function planPdf(doc: ShareDoc): Promise<Uint8Array<ArrayBuffer>> {
  const images = new Map<string, HTMLImageElement>();
  const thumb = (p: Photo) => p.small ?? p.src;
  const wanted = new Set(doc.days.flatMap((d) => d.stops.flatMap((s) => (s.photo ? [thumb(s.photo)] : []))));
  if (doc.photo) wanted.add(doc.photo.src);
  await Promise.all([
    ...[...wanted].map(async (src) => {
      const img = await loadImage(src);
      if (img) images.set(src, img);
    }),
    document.fonts.load(`700 14px ${FONT}`).catch(() => []),
  ]);

  const pages: PdfPage[] = [];
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * SCALE);
  canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t("This phone could not make the PDF."));
  let links: PdfLink[] = [];
  let y = M;

  const font = (size: number, weight = 400) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
  };
  const measure = (s: string) => ctx.measureText(s).width;
  const start = () => {
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "alphabetic";
    links = [];
    y = M;
  };
  const finish = async () => {
    font(8);
    ctx.fillStyle = GREY;
    ctx.fillText(String(pages.length + 1), W - M - measure(String(pages.length + 1)), H - 16);
    ctx.fillText(wrapText(doc.title, W - 2 * M - 40, measure, 1)[0] ?? "", M, H - 16);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.86));
    if (!blob) throw new Error(t("This phone could not make the PDF."));
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), px: [canvas.width, canvas.height], links });
  };
  /** Start a new page unless `h` more points fit on this one. */
  const need = async (h: number) => {
    if (y + h <= BOTTOM || y === M) return;
    await finish();
    start();
  };
  /** Text lines from the current y down; moves y past them. */
  const write = (lines: string[], x: number, size: number, color: string, weight = 400, lead = 1.4) => {
    font(size, weight);
    ctx.fillStyle = color;
    for (const l of lines) {
      ctx.fillText(l, x, y + size);
      y += size * lead;
    }
  };
  const picture = (img: HTMLImageElement, x: number, top: number, w: number, h: number, radius = 0) => {
    const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const sw = w / k;
    const sh = h / k;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, top, w, h, radius);
    ctx.clip();
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, top, w, h);
    ctx.restore();
  };

  start();
  const hero = doc.photo && images.get(doc.photo.src);
  if (hero) picture(hero, 0, 0, W, HERO);
  else {
    ctx.fillStyle = GREEN;
    ctx.fillRect(0, 0, W, HERO);
  }
  const shade = ctx.createLinearGradient(0, HERO * 0.2, 0, HERO);
  shade.addColorStop(0, "rgba(6,20,16,0)");
  shade.addColorStop(1, "rgba(6,20,16,0.8)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, HERO);
  font(26, 700);
  const title = wrapText(doc.title, W - 2 * M, measure, 2);
  y = HERO - 38 - title.length * 31;
  write(title, M, 26, "#ffffff", 700, 1.2);
  y += 3;
  write([doc.sub], M, 12, "#ffffff");
  y = HERO + 16;
  if (doc.hotel) {
    font(11, 600);
    const top = y;
    write(wrapText(t("Stay: {name}", { name: doc.hotel.name }), W - 2 * M, measure, 2), M, 11, GREEN, 600);
    links.push({ url: doc.hotel.url, x: M, y: top, w: W - 2 * M, h: y - top });
    y += 2;
  }
  write([t("Tap a place to open it in Google Maps.")], M, 9.5, GREY);

  const textX = M + THUMB + 12;
  const textW = W - M - textX;
  for (const d of doc.days) {
    font(10);
    const flight = d.flight ? wrapText(d.flight, W - 2 * M, measure) : [];
    // Keep the heading with the first stop under it.
    await need(14 + 40 + flight.length * 14 + (d.stops.length ? 95 : 20));
    y += 14;
    const top = y;
    write([d.title], M, 17, INK, 700, 1.3);
    write([d.sub], M, 10.5, GREY);
    if (d.route) {
      font(10.5, 600);
      const label = t("See the route");
      const w = measure(label);
      ctx.fillStyle = GREEN;
      ctx.fillText(label, W - M - w, top + 17);
      links.push({ url: d.route, x: W - M - w - 6, y: top, w: w + 12, h: 26 });
    }
    write(flight, M, 10, GREEN);
    y += 6;
    if (!d.stops.length) write([d.empty], M, 10.5, GREY);
    for (const [i, s] of d.stops.entries()) {
      font(13, 700);
      const name = wrapText(s.name, textW, measure, 3);
      font(9.5);
      const lines = s.lines.flatMap((l) => wrapText(l, textW, measure, 3));
      font(10);
      const note = s.note ? wrapText(s.note, textW - 16, measure, 12) : [];
      const h = name.length * 13 * 1.3 + lines.length * 9.5 * 1.4 + (note.length ? note.length * 14 + 14 : 0);
      await need((s.slot ? 20 : 0) + Math.max(h, THUMB) + 10);
      if (s.slot) {
        write([s.slot], M, 10.5, GREEN, 600);
        y += 4;
      }
      const from = y;
      const img = s.photo && images.get(thumb(s.photo));
      if (img) picture(img, M, from, THUMB, THUMB, 10);
      else {
        ctx.fillStyle = "#cfe8df";
        ctx.beginPath();
        ctx.roundRect(M, from, THUMB, THUMB, 10);
        ctx.fill();
        font(18, 700);
        ctx.fillStyle = GREEN;
        ctx.fillText(String(i + 1), M + (THUMB - measure(String(i + 1))) / 2, from + THUMB / 2 + 6.5);
      }
      write(name, textX, 13, INK, 700, 1.3);
      write(lines, textX, 9.5, GREY);
      links.push({ url: s.url, x: M, y: from, w: W - 2 * M, h: Math.max(y - from, THUMB) });
      if (note.length) {
        y += 4;
        ctx.fillStyle = "#ffeec8";
        ctx.beginPath();
        ctx.roundRect(textX, y, textW, note.length * 14 + 8, 6);
        ctx.fill();
        y += 4;
        write(note, textX + 8, 10, "#5b3a00");
        y += 4;
      }
      y = Math.max(y, from + THUMB) + 10;
    }
  }

  // The photos' licences ask for their makers to be named wherever they are shown.
  const used = [doc.photo, ...doc.days.flatMap((d) => d.stops.map((s) => s.photo))].filter((p): p is Photo => !!p && (images.has(p.src) || images.has(thumb(p))));
  const credits = [...new Map(used.map((p) => [p.src, p])).values()];
  if (credits.length) {
    await need(50);
    y += 12;
    write([t("Photos")], M, 9, GREY, 600);
    for (const p of credits) {
      font(7.5);
      const lines = wrapText([t(p.place), p.by || t("Wikipedia"), p.licence].filter(Boolean).join(" · "), W - 2 * M, measure, 2);
      await need(lines.length * 10.5);
      const top = y;
      write(lines, M, 7.5, GREY);
      if (p.page) links.push({ url: p.page, x: M, y: top, w: W - 2 * M, h: y - top });
    }
  }
  await finish();
  return makePdf(doc.title, [W, H], pages);
}
