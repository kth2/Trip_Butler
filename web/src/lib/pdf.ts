/** A small PDF writer: each page is one JPEG picture with tappable links on top.
 *
 * Pages are drawn on a canvas with the phone's own fonts, so Chinese shows
 * without shipping a font of several megabytes with the app. */

export interface PdfLink {
  url: string;
  /** Points from the page's top left. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfPage {
  jpeg: Uint8Array;
  /** Size of the picture in pixels. */
  px: [number, number];
  links: PdfLink[];
}

/** A PDF text string: UTF-16 with its byte order mark, in hex. */
function hexText(s: string): string {
  let out = "FEFF";
  for (let i = 0; i < s.length; i++) out += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${out}>`;
}

/** Links are ASCII in a PDF, with its string delimiters escaped. */
function uriText(url: string): string {
  return `(${new URL(url).href.replace(/[\\()]/g, (c) => `\\${c}`)})`;
}

/** `size` is the page's width and height in points. */
export function makePdf(title: string, size: [number, number], pages: PdfPage[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let at = 0;
  const put = (p: string | Uint8Array) => {
    const b = typeof p === "string" ? enc.encode(p) : p;
    parts.push(b);
    at += b.length;
  };
  const object = (n: number, dict: string, stream?: Uint8Array) => {
    offsets[n] = at;
    put(`${n} 0 obj\n${dict}\n`);
    if (stream) {
      put("stream\n");
      put(stream);
      put("\nendstream\n");
    }
    put("endobj\n");
  };
  const [w, h] = size;
  const n2 = (n: number) => String(Math.round(n * 100) / 100);

  // Objects 1-3 are the catalog, page list and title; each page then takes three.
  const pageNo = (i: number) => 4 + i * 3;
  put("%PDF-1.4\n");
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageNo(i)} 0 R`).join(" ")}] >>`);
  object(3, `<< /Title ${hexText(title)} /Producer (Trip Butler) >>`);
  pages.forEach((p, i) => {
    const n = pageNo(i);
    const links = p.links
      .map((l) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${n2(l.x)} ${n2(h - l.y - l.h)} ${n2(l.x + l.w)} ${n2(h - l.y)}] /A << /S /URI /URI ${uriText(l.url)} >> >>`)
      .join("\n");
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R /Annots [${links}] >>`);
    const draw = enc.encode(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`);
    object(n + 1, `<< /Length ${draw.length} >>`, draw);
    object(
      n + 2,
      `<< /Type /XObject /Subtype /Image /Width ${p.px[0]} /Height ${p.px[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`,
      p.jpeg,
    );
  });
  const count = 4 + pages.length * 3;
  const xref = at;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) put(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(at);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
