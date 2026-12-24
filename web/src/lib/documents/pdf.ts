/** PDF text and page images with pdf.js (Node build). Scripts inside a PDF are never run: pdf.js only runs them with its separate sandbox, which is not loaded. */
import { createRequire } from "node:module";
import path from "node:path";
import { wordsToLines, type Line, type Word } from "./layout";

export const MAX_PDF_PAGES = 20;
export type PdfError = "encrypted" | "malformed" | "too_many_pages";
export class PdfReadError extends Error { constructor(public readonly code: PdfError) { super(code); } }

async function open(data: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const root = path.dirname(createRequire(path.join(process.cwd(), "package.json")).resolve("pdfjs-dist/package.json"));
  const dir = (d: string) => path.join(root, d).replace(/\\/g, "/") + "/";
  const task = pdfjs.getDocument({
    data: new Uint8Array(data), // pdf.js takes ownership of the buffer it is given
    standardFontDataUrl: dir("standard_fonts"), cMapUrl: dir("cmaps"), wasmUrl: dir("wasm"), iccUrl: dir("iccs"),
    verbosity: 0, maxImageSize: 40_000_000, stopAtErrors: false,
  });
  try {
    return { task, doc: await task.promise };
  } catch (e) {
    void task.destroy();
    throw new PdfReadError((e as Error).name === "PasswordException" ? "encrypted" : "malformed");
  }
}

export async function readPdfText(data: Uint8Array): Promise<{ pages: number; lines: Line[] }> {
  const { task, doc } = await open(data);
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new PdfReadError("too_many_pages");
    const lines: Line[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const words: Word[] = [];
      for (const it of (await page.getTextContent()).items) {
        if (!("str" in it) || !it.str.trim()) continue;
        const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
        const h = it.height || Math.hypot(it.transform[2], it.transform[3]) || 1;
        words.push({ text: it.str, x0: x / vp.width, x1: (x + it.width) / vp.width, y: y - h, h, conf: 1 });
      }
      lines.push(...wordsToLines(words, n, vp.width));
    }
    return { pages: doc.numPages, lines };
  } catch (e) {
    throw e instanceof PdfReadError ? e : new PdfReadError("malformed");
  } finally {
    void task.destroy();
  }
}

/** One page as PNG, at most `maxWidth` pixels wide and about 2.5 times as high. */
export async function renderPdfPage(data: Uint8Array, n: number, maxWidth: number): Promise<{ png: Buffer; pages: number }> {
  const { task, doc } = await open(data);
  try {
    if (n < 1 || n > doc.numPages) throw new PdfReadError("malformed");
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(maxWidth / base.width, (maxWidth * 2.5) / base.height) });
    const { createCanvas } = await import("@napi-rs/canvas");
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: "#ffffff" }).promise;
    return { png: await canvas.encode("png"), pages: doc.numPages };
  } catch (e) {
    throw e instanceof PdfReadError ? e : new PdfReadError("malformed");
  } finally {
    void task.destroy();
  }
}
