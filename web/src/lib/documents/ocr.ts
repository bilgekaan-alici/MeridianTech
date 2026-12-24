/**
 * Text recognition with Tesseract (WebAssembly), on this server: no external service, no cost per page, and the
 * document does not leave the application. Turkish and English language data come from npm packages.
 */
import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { wordsToLines, type Line, type Word } from "./layout";

export const OCR_ENGINE = "tesseract-7";
const PAGE_TIMEOUT_MS = 45_000;
export class OcrError extends Error { constructor() { super("ocr_failed"); } }

type Worker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;

/** Both language files in one private folder: Tesseract.js reads all languages from a single path. */
let langDir: Promise<string> | null = null;
async function prepareLanguages(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "meridian-ocr-"));
  await Promise.all(["tur", "eng"].map((l) =>
    copyFile(path.join(process.cwd(), "node_modules", "@tesseract.js-data", l, "4.0.0_best_int", `${l}.traineddata.gz`), path.join(dir, `${l}.traineddata.gz`))));
  return dir;
}

async function startWorker(): Promise<Worker> {
  const { createWorker, OEM } = await import("tesseract.js");
  langDir ??= prepareLanguages();
  const langPath = await langDir.catch((e) => { langDir = null; throw e; });
  // errorHandler: without it a worker error is thrown outside the request and would stop the server.
  return createWorker(["tur", "eng"], OEM.LSTM_ONLY, { langPath, gzip: true, cacheMethod: "none", errorHandler: () => {} });
}

let queue: Promise<unknown> = Promise.resolve();
/** One document at a time per server instance: recognition uses a full CPU core and about 200 MB. */
export function ocrPages(images: { data: Buffer; width: number }[]): Promise<Line[]> {
  const run = queue.then(() => recognize(images));
  queue = run.catch(() => {});
  return run;
}

async function recognize(images: { data: Buffer; width: number }[]): Promise<Line[]> {
  let worker = null as Worker | null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = async () => {
      const w = (worker = await startWorker());
      const lines: Line[] = [];
      for (const [i, img] of images.entries()) {
        const { data } = await w.recognize(img.data, {}, { blocks: true, text: false });
        const words: Word[] = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((x) => ({
          // the line's height, not the word's: "," and "." would otherwise start lines of their own
          text: x.text, x0: x.bbox.x0 / img.width, x1: x.bbox.x1 / img.width, y: l.bbox.y0, h: l.bbox.y1 - l.bbox.y0, conf: x.confidence / 100,
        })))));
        lines.push(...wordsToLines(words, i + 1, img.width));
      }
      return lines;
    };
    const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new OcrError()), PAGE_TIMEOUT_MS * images.length); });
    return await Promise.race([work(), timeout]);
  } catch {
    throw new OcrError();
  } finally {
    clearTimeout(timer);
    await worker?.terminate().catch(() => {});
  }
}
