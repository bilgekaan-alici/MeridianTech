/**
 * Words with positions → lines and cells. Shared by PDF text and OCR, so both go through one field reader.
 * x is a fraction of the page width; y and h are in the page's own units, downwards.
 */
export interface Word { text: string; x0: number; x1: number; y: number; h: number; conf: number } // conf 0..1
export interface Cell { text: string; x0: number; x1: number; conf: number }
export interface Line { page: number; cells: Cell[] }

/** `aspect` = page width in y units, needed to compare a horizontal gap with the text height. */
export function wordsToLines(words: Word[], page: number, aspect: number): Line[] {
  const sorted = words.filter((w) => w.text.trim()).sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows: { c: number; h: number; words: Word[] }[] = [];
  for (const w of sorted) {
    const c = w.y + w.h / 2;
    const row = rows.at(-1);
    if (row && Math.abs(c - row.c) < 0.55 * Math.min(row.h, w.h || row.h)) {
      row.words.push(w);
      row.c += (c - row.c) / row.words.length;
      row.h = Math.max(row.h, w.h);
    } else rows.push({ c, h: w.h || 1, words: [w] });
  }
  return rows.map(({ h, words: ws }) => {
    ws.sort((a, b) => a.x0 - b.x0);
    const cells: (Cell & { n: number })[] = [];
    for (const w of ws) {
      const last = cells.at(-1);
      const gap = last ? (w.x0 - last.x1) * aspect : Infinity;
      if (last && gap < 1.1 * h) {
        last.text += (gap > 0.12 * h && !last.text.endsWith(" ") ? " " : "") + w.text;
        last.x1 = Math.max(last.x1, w.x1);
        last.conf = (last.conf * last.n + w.conf) / (last.n + 1);
        last.n++;
      } else cells.push({ text: w.text, x0: w.x0, x1: w.x1, conf: w.conf, n: 1 });
    }
    return { page, cells: cells.map(({ text, x0, x1, conf }) => ({ text: text.replace(/\s+/g, " ").trim(), x0, x1, conf })).filter((c) => c.text) };
  });
}

/** Plain text of the document, columns separated by a tab. */
export const linesToText = (lines: Line[]): string => lines.map((l) => l.cells.map((c) => c.text).join("\t")).join("\n");

/** Lower case without Turkish diacritics, same length as the input, so positions carry over. */
export const fold = (s: string): string =>
  [...s].map((ch) => ({ "İ": "i", "I": "i", "ı": "i", "Ş": "s", "ş": "s", "Ğ": "g", "ğ": "g", "Ü": "u", "ü": "u", "Ö": "o", "ö": "o", "Ç": "c", "ç": "c" })[ch] ?? (ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch)).join("");
