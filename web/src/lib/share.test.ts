import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "./i18n";
import { makePdf } from "./pdf";
import { pdfName, planText, wrapText, type ShareDoc } from "./share";

afterEach(() => setLang("en"));

const stop = { slot: null, lines: [], note: null, url: "https://example.com/", photo: null };
const doc: ShareDoc = {
  title: "Chengdu",
  sub: "1 Mar – 2 Mar · 2 days",
  photo: null,
  hotel: { name: "Hotel A", url: "https://example.com/" },
  days: [
    { title: "Day 1", sub: "Mon · 1 Mar", flight: "Lands 13:20", route: null, empty: "Free day.", stops: [{ ...stop, slot: "Morning", name: "Wuhou Shrine", note: "book ahead" }, { ...stop, name: "Jinli" }] },
    { title: "Day 2", sub: "Tue · 2 Mar", flight: null, route: null, empty: "Free day.", stops: [] },
  ],
};

describe("plan as text", () => {
  it("lists each day with its stops and notes, without links", () => {
    expect(planText(doc)).toBe(
      "Chengdu\n1 Mar – 2 Mar · 2 days\nStay: Hotel A\n\nDay 1 · Mon · 1 Mar\nLands 13:20\nMorning\n- Wuhou Shrine (book ahead)\n- Jinli\n\nDay 2 · Tue · 2 Mar\nFree day.",
    );
  });
});

describe("wrapping", () => {
  const width = (s: string) => [...s].length;
  it("breaks English at words and Chinese anywhere", () => {
    expect(wrapText("one two three", 7, width)).toEqual(["one two", "three"]);
    expect(wrapText("成都武侯祠博物馆", 3, width)).toEqual(["成都武", "侯祠博", "物馆"]);
    expect(wrapText("成都武，侯祠", 3, width)).toEqual(["成都", "武，侯", "祠"]);
  });
  it("splits a word that is too long, and ends cut text in …", () => {
    expect(wrapText("abcdefgh", 3, width)).toEqual(["abc", "def", "gh"]);
    expect(wrapText("one two three", 5, width, 1)).toEqual(["one…"]);
  });
});

describe("pdf", () => {
  it("has right offsets for every object and escapes links", () => {
    const page = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), px: [10, 20] as [number, number], links: [{ url: "https://example.com/a(b)?q=成都", x: 1, y: 2, w: 3, h: 4 }] };
    const s = new TextDecoder("latin1").decode(makePdf("成都", [420, 595], [page, page]));
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    const at = Number(s.match(/startxref\n(\d+)/)![1]);
    expect(s.slice(at, at + 4)).toBe("xref");
    const rows = [...s.slice(at).matchAll(/^(\d{10}) 00000 n $/gm)];
    expect(rows).toHaveLength(9);
    rows.forEach((r, i) => expect(s.slice(Number(r[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(s).toContain("(https://example.com/a\\(b\\)?q=%E6%88%90%E9%83%BD)");
    expect(s).toContain("/Title <FEFF621090FD>");
  });
  it("names the file safely", () => {
    expect(pdfName('成都: 5/天 "春"')).toBe("成都 5 天 春.pdf");
    expect(pdfName("")).toBe("Trip.pdf");
  });
});
