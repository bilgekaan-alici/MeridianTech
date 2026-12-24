import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { docAmount, docDate, findIban } from "./invoice-text";
import { imageSize, sniff } from "./sniff";
import { readVisualDocument } from "./visual";

/** Minimal one-page PDF from objects; `stream` objects are binary-safe. */
function pdf(objects: (string | { dict: string; stream: Buffer })[]): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const at: number[] = [];
  const len = () => parts.reduce((s, p) => s + p.length, 0);
  objects.forEach((o, i) => {
    at.push(len());
    parts.push(Buffer.from(`${i + 1} 0 obj\n`));
    if (typeof o === "string") parts.push(Buffer.from(o));
    else parts.push(Buffer.from(`<< ${o.dict} /Length ${o.stream.length} >>\nstream\n`), o.stream, Buffer.from("\nendstream"));
    parts.push(Buffer.from("\nendobj\n"));
  });
  const x = len();
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`));
  return Buffer.concat(parts);
}
type Item = [x: number, y: number, text: string];
const textPdf = (items: Item[]) => pdf([
  "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
  { dict: "", stream: Buffer.from(items.map(([x, y, s]) => `BT /F1 10 Tf ${x} ${842 - y} Td (${s.replace(/[()\\]/g, "\\$&")}) Tj ET`).join("\n"), "latin1") },
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
]);
async function picture(items: Item[], format: "png" | "jpeg") {
  const k = 2.6, c = createCanvas(Math.round(595 * k), Math.round(842 * k)), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#111"; g.font = `${11 * k}px Arial, "DejaVu Sans", "Liberation Sans", sans-serif`;
  for (const [x, y, s] of items) g.fillText(s, x * k, y * k);
  return { data: format === "png" ? await c.encode("png") : await c.encode("jpeg", 90), w: c.width, h: c.height };
}

const ENGLISH: Item[] = [
  [40, 50, "INVOICE"], [40, 75, "Northwind Supplies Ltd"], [40, 90, "12 Harbour Street, London"],
  [350, 75, "Invoice No:"], [450, 75, "INV-2026-0042"], [350, 90, "Invoice Date:"], [450, 90, "12 March 2026"], [350, 105, "Due Date:"], [450, 105, "11 April 2026"],
  [40, 140, "Bill To:"], [40, 155, "Acme Trading Inc"], [40, 170, "5 Market Road"],
  [40, 220, "Description"], [300, 220, "Qty"], [370, 220, "Unit Price"], [480, 220, "Amount"],
  [40, 240, "Steel brackets"], [300, 240, "10"], [370, 240, "45.00"], [480, 240, "450.00"],
  [40, 255, "Delivery"], [300, 255, "1"], [370, 255, "750.00"], [480, 255, "750.00"],
  [370, 300, "Subtotal"], [480, 300, "$1,200.00"], [370, 315, "VAT (20%)"], [480, 315, "$240.00"], [370, 330, "Total"], [480, 330, "$1,440.00"],
];
const TURKISH: Item[] = [
  [40, 50, "Yıldız Çelik Sanayi A.Ş."], [40, 66, "VKN: 1234567890"], [330, 50, "Fatura No: YLD2026000000123"], [330, 66, "Fatura Tarihi: 05.02.2026"], [330, 82, "Vade Tarihi: 07.03.2026"],
  [40, 120, "SAYIN"], [40, 136, "Güneş Dış Ticaret Ltd. Şti."],
  [330, 300, "Ara Toplam"], [470, 300, "10.000,00 TL"], [330, 318, "Hesaplanan KDV (%20)"], [470, 318, "2.000,00 TL"], [330, 336, "Ödenecek Tutar"], [470, 336, "12.000,00 TL"],
];

describe("values", () => {
  it("reads Turkish and English amounts", () => {
    expect(["1.234,56", "1,234.56", "1 234,56", "1.234", "12,5", "7"].map(docAmount)).toEqual([123456, 123456, 123456, 123400, 1250, 700]);
    expect(docAmount("1.23.4")).toBeNull();
  });
  it("reads dates day first and flags the ambiguous ones", () => {
    expect(docDate("05.02.2026")).toEqual({ date: "2026-02-05", ambiguous: false });
    expect(docDate("5 Şubat 2026")?.date).toBe("2026-02-05");
    expect(docDate("March 12, 2026")?.date).toBe("2026-03-12");
    expect(docDate("05/02/2026")).toEqual({ date: "2026-02-05", ambiguous: true });
    expect(docDate("02/25/2026")).toEqual({ date: "2026-02-25", ambiguous: false });
    expect(docDate("31.02.2026")).toBeNull();
  });
  it("accepts only an IBAN with a correct check", () => {
    expect(findIban("IBAN: TR33 0006 1005 1978 6457 8413 26")).toBe("TR330006100519786457841326");
    expect(findIban("TR33 0006 1005 1978 6457 8413 27")).toBeNull();
  });
});

describe("text PDF", () => {
  it("reads the fields, the table and scores", async () => {
    const r = await readVisualDocument(textPdf(ENGLISH), "pdf");
    if (!r.ok) throw new Error(r.error);
    const v = r.invoice;
    expect(v).toMatchObject({ format: "pdf", number: "INV-2026-0042", issueDate: "2026-03-12", dueDate: "2026-04-11", currency: "USD", taxExclusiveMinor: 120000, taxMinor: 24000, payableMinor: 144000 });
    expect(v.supplier.name).toBe("Northwind Supplies Ltd");
    expect(v.customer.name).toBe("Acme Trading Inc");
    expect(v.lines.map((l) => [l.name, l.quantity, l.unitPriceMinor, l.lineTotalMinor])).toEqual([["Steel brackets", 10, 4500, 45000], ["Delivery", 1, 75000, 75000]]);
    expect(v.confidence?.total).toBeGreaterThan(0.9);
    expect(v.confidence?.supplier).toBeLessThan(0.7); // a guess from the position only, so it is marked
    expect(r.issues.map((i) => `${i.field}:${i.code}`)).toEqual(["supplier:low_confidence"]);
  });
  it("reports totals that do not add up and missing fields instead of guessing", async () => {
    const r = await readVisualDocument(textPdf(ENGLISH.filter(([, , s]) => !/INV-2026|Acme/.test(s)).map(([x, y, s]) => [x, y, s === "$1,440.00" ? "$1,540.00" : s])), "pdf");
    if (!r.ok) throw new Error(r.error);
    expect(r.invoice.number).toBeNull();
    const codes = r.issues.map((i) => `${i.field}:${i.code}:${i.severity}`);
    expect(codes).toContain("number:missing:error");
    expect(codes).toContain("total:totals_inconsistent:error");
  });
});

describe("scans", () => {
  it("reads a Turkish invoice photo", async () => {
    const r = await readVisualDocument((await picture(TURKISH, "png")).data, "png");
    if (!r.ok) throw new Error(r.error);
    expect(r.invoice).toMatchObject({ format: "image-ocr", number: "YLD2026000000123", issueDate: "2026-02-05", dueDate: "2026-03-07", currency: "TRY", taxExclusiveMinor: 1000000, taxMinor: 200000, payableMinor: 1200000 });
    expect(r.invoice.customer.name).toMatch(/Güneş/);
    expect(r.invoice.supplier).toMatchObject({ taxId: "1234567890" });
    expect(r.parserVersion).toContain("tesseract");
  }, 60_000);
  it("recognises a PDF that holds only a picture", async () => {
    const p = await picture(ENGLISH, "jpeg");
    const r = await readVisualDocument(pdf([
      "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /XObject << /I 5 0 R >> >> >>",
      { dict: "", stream: Buffer.from("q 595 0 0 842 0 0 cm /I Do Q") },
      { dict: `/Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, stream: p.data },
    ]), "pdf");
    if (!r.ok) throw new Error(r.error);
    expect(r.invoice).toMatchObject({ format: "pdf-ocr", number: "INV-2026-0042", payableMinor: 144000, issueDate: "2026-03-12" });
  }, 60_000);
});

describe("bad files", () => {
  it("identifies files by content", () => {
    expect(sniff(Buffer.from("%PDF-1.7 ..."))).toBe("pdf");
    expect(sniff(Buffer.from("\uFEFF<?xml version='1.0'?>"))).toBe("xml");
    expect(sniff(Buffer.from("MZ\x90\0 program"))).toBeNull();
    expect(sniff(Buffer.alloc(0))).toBeNull();
  });
  it("refuses damaged files, blank pages and image bombs", async () => {
    expect(await readVisualDocument(Buffer.from("%PDF-1.4 broken"), "pdf")).toMatchObject({ ok: false, error: "malformed" });
    expect(await readVisualDocument(textPdf([]), "pdf")).toMatchObject({ ok: false, error: "no_text" });
    const bomb = Buffer.from("89504e470d0a1a0a0000000d49484452000186a0000186a00802000000", "hex");
    expect(imageSize(bomb, "png")).toEqual({ width: 100000, height: 100000 });
    expect(await readVisualDocument(bomb, "png")).toMatchObject({ ok: false, error: "too_large" });
    expect(await readVisualDocument(Buffer.concat([bomb.subarray(0, 16), Buffer.from("0000006400000064", "hex"), Buffer.from("garbage")]), "png")).toMatchObject({ ok: false });
  }, 60_000);
});
