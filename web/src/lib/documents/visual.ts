import { parseInvoiceLines, TEXT_PARSER_VERSION } from "./invoice-text";
import type { Line } from "./layout";
import { OCR_ENGINE, ocrPages } from "./ocr";
import { PdfReadError, readPdfText, renderPdfPage } from "./pdf";
import { imageSize, MAX_PIXELS } from "./sniff";
import type { ParseError, ParseResult } from "./types";

/** Recognition is slow (seconds per page); an invoice's fields are on its first pages. */
export const MAX_OCR_PAGES = 3;
const OCR_WIDTH = 1800; // about 220 dpi on A4

const letters = (lines: Line[]) => lines.reduce((s, l) => s + l.cells.reduce((n, c) => n + c.text.replace(/[^\p{L}\d]/gu, "").length, 0), 0);
const fail = (error: ParseError): ParseResult => ({ ok: false, error, parserVersion: TEXT_PARSER_VERSION });

/** PDF (text first, recognition when it is a scan) or image → invoice fields for review. Never throws for a bad file. */
export async function readVisualDocument(buf: Buffer, type: "pdf" | "png" | "jpeg"): Promise<ParseResult> {
  try {
    if (type !== "pdf") {
      const size = imageSize(buf, type);
      if (!size || !size.width || !size.height) return fail("malformed");
      if (size.width * size.height > MAX_PIXELS) return fail("too_large");
      return parseInvoiceLines(await ocrPages([{ data: buf, width: size.width }]), "image-ocr", OCR_ENGINE);
    }
    const { pages, lines } = await readPdfText(buf);
    if (letters(lines) >= 40) return parseInvoiceLines(lines, "pdf");
    const images: { data: Buffer; width: number }[] = [];
    for (let n = 1; n <= Math.min(pages, MAX_OCR_PAGES); n++) {
      const { png } = await renderPdfPage(buf, n, OCR_WIDTH);
      images.push({ data: png, width: imageSize(png, "png")!.width });
    }
    const r = parseInvoiceLines(await ocrPages(images), "pdf-ocr", OCR_ENGINE);
    if (r.ok && pages > MAX_OCR_PAGES) r.issues.push({ field: "pages", code: "pages_skipped", severity: "warning", params: { read: MAX_OCR_PAGES, pages } });
    return r;
  } catch (e) {
    return fail(e instanceof PdfReadError ? e.code : "ocr_failed");
  }
}
