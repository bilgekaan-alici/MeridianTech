/**
 * Reads a CSV/XLSX/XLS file into header-keyed rows. Used by the browser (preview)
 * and by the server (commit), so both see exactly the same rows: the server
 * imports what it parsed from the stored original, never rows sent by the client.
 */
import { normHeader } from "./headers";
import { INVOICE_ALIASES } from "./invoices";
import { TRANSACTION_ALIASES, parseAmount, parseDate } from "./transactions";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20_000;

export type ImportExt = "csv" | "xlsx" | "xls";
export const IMPORT_MIME: Record<ImportExt, string> = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
};

export type ParseError = "too_large" | "empty" | "bad_type" | "not_matching_type" | "unreadable" | "too_many_rows";
/** How the file was written, and the lines above the column names. */
export interface FileSource { content: "text" | "workbook" | "html"; encoding: "utf-8" | "windows-1254" | null; separator: string | null; above: string[] }
export type ParsedFile = { ok: true; ext: ImportExt; headers: string[]; headerRow: number; rows: Record<string, unknown>[]; lines: number[]; source: FileSource } | { ok: false; error: ParseError };

export function importExt(name: string): ImportExt | null {
  const e = name.toLowerCase().split(".").pop();
  return e === "csv" || e === "xlsx" || e === "xls" ? e : null;
}

type Content = "text" | "workbook" | "html";
/**
 * What the file really holds: ZIP for .xlsx, text without NUL bytes for .csv. Banks and accounting programs also name a web
 * table, tab separated text or a new workbook ".xls"; Excel opens those, so they are read here too. null: something else.
 */
function contentOf(ext: ImportExt, b: Uint8Array): Content | null {
  const starts = (...x: number[]) => x.every((v, i) => b[i] === v), zip = starts(0x50, 0x4b, 0x03, 0x04), text = !b.subarray(0, 8192).includes(0);
  if (ext === "xlsx") return zip ? "workbook" : null;
  if (ext === "csv") return text && !zip ? "text" : null;
  if (zip || starts(0xd0, 0xcf, 0x11, 0xe0)) return "workbook";
  if (!text) return null;
  const head = new TextDecoder("latin1").decode(b.subarray(0, 65_536));
  return /<table[\s>]/i.test(head) ? "html" : !head.trimStart().startsWith("<") && head.includes("\t") ? "text" : null;
}

const KNOWN = new Set([...Object.values(INVOICE_ALIASES), ...Object.values(TRANSACTION_ALIASES)].flat().map(normHeader));
const HEADER_SEARCH_ROWS = 25;
type Line = { line: number; cells: string[] };
const score = (cells: string[]) => new Set(cells.map(normHeader).filter((n) => KNOWN.has(n))).size;

const best = (lines: Line[]) => Math.max(0, ...lines.slice(0, HEADER_SEARCH_ROWS).map((l) => score(l.cells)));

/** Programs often put a title, the company and the period above the column names. The names are in the row with the most known ones. */
function toRecords(all: Line[]) {
  let at = 0;
  all.slice(0, HEADER_SEARCH_ROWS).forEach((l, i) => { if (score(l.cells) >= 2 && score(l.cells) > score(all[at].cells)) at = i; });
  // A list without column names: the first row is already an invoice or a movement, so it must not disappear as a heading.
  const first = all[at]?.cells ?? [], headless = score(first) === 0 && first.some((c) => parseDate(c)) && first.some((c) => /\d/.test(c) && !parseDate(c) && (parseAmount(c, "comma") ?? parseAmount(c, "dot")) !== null);
  const used = new Set<string>();
  const names = (headless ? first.map(() => "") : first).map((c, i) => {
    const base = c.trim() || `#${i + 1}`;
    let name = base;
    for (let n = 1; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    return name;
  });
  const body = all.slice(headless ? at : at + 1);
  const filled = names.map((n, i) => !n.startsWith("#") || body.some((l) => l.cells[i]?.trim()));
  return {
    above: headless ? [] : all.slice(0, at).map((l) => l.cells.filter((c) => c.trim()).join(" ")),
    headers: names.filter((_, i) => filled[i]), headerRow: headless ? 1 : all[at]?.line ?? 1, lines: body.map((l) => l.line),
    rows: body.map((l) => Object.fromEntries(names.flatMap((n, i) => (filled[i] ? [[n, l.cells[i] ?? ""]] : [])))) as Record<string, unknown>[],
  };
}

/**
 * The currency sign of a number format, which the stored number does not have: [$$-409]#,##0.00 or #,##0.00 "€". A cell that
 * only names a built-in money format has no text here: Excel shows it with the sign of the reader's own country, so it says nothing.
 */
export function formatSign(format: string): string {
  return /\[\$([^\]-]+)/.exec(format)?.[1].trim() ?? /[$€£₺]/.exec(format.replace(/\[\$?-[^\]]*\]/g, ""))?.[0] ?? "";
}

/** UTF-8, or the Windows encoding for Turkish that older programs write. */
function isUtf8(bytes: ArrayBuffer): boolean { try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return true; } catch { return false; } }
const decodeText = (bytes: ArrayBuffer) => new TextDecoder(isUtf8(bytes) ? "utf-8" : "windows-1254").decode(bytes);

export async function parseTabular(name: string, bytes: ArrayBuffer): Promise<ParsedFile> {
  if (bytes.byteLength > MAX_IMPORT_BYTES) return { ok: false, error: "too_large" };
  if (bytes.byteLength === 0) return { ok: false, error: "empty" };
  const ext = importExt(name);
  if (!ext) return { ok: false, error: "bad_type" };
  const content = contentOf(ext, new Uint8Array(bytes));
  if (!content) return { ok: false, error: "not_matching_type" };
  let all: Line[], separator: string | null = null;
  try {
    if (content === "text") {
      const Papa = (await import("papaparse")).default;
      // TextDecoder drops a UTF-8 BOM in both the browser and Node, so headers match.
      const text = decodeText(bytes);
      // The separator that shows the most known names. A title above them or decimal commas mislead the library's own guess.
      const tried = [",", ";", "\t", "|"].map((d) => ({ d, n: Math.max(0, ...Papa.parse<string[]>(text, { delimiter: d, preview: HEADER_SEARCH_ROWS }).data.map(score)) })).sort((a, b) => b.n - a.n)[0];
      const delimiter = tried.n >= 2 ? tried.d : Papa.parse(text, { preview: HEADER_SEARCH_ROWS, skipEmptyLines: true }).meta.delimiter;
      separator = delimiter;
      all = Papa.parse<string[]>(text, { delimiter }).data.map((cells, i) => ({ line: i + 1, cells }));
    } else {
      const XLSX = await import("xlsx");
      // The cells of a web table stay text: "12.500" must not be read as twelve and a half on the way.
      const wb = content === "html" ? XLSX.read(decodeText(bytes), { type: "string", raw: true }) : XLSX.read(new Uint8Array(bytes), { type: "array", cellDates: false, cellNF: true, raw: false });
      // Amounts come from the stored number, not from its display: "#,##0" would show 1234 as "1,234" and the General
      // format 118.125 with three decimals. Dates are written as
      // 2026-12-31: their display can be 12/31/26, which nobody can tell from 31/12/26.
      const linesOf = (sheet: (typeof wb.Sheets)[string]): Line[] => {
        for (const k of Object.keys(sheet)) {
          const c = k.startsWith("!") ? null : sheet[k];
          if (c?.t !== "n" || typeof c.v !== "number") continue;
          if (!XLSX.SSF.is_date(String(c.z ?? ""))) { c.w = formatSign(String(c.z ?? "")) + (Number.isInteger(c.v) ? String(c.v) : c.v.toFixed(2)); continue; }
          const d = c.v >= 1 ? XLSX.SSF.parse_date_code(c.v, { date1904: !!wb.Workbook?.WBProps?.date1904 }) : null;
          if (d) c.w = `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
        }
        return XLSX.utils.sheet_to_json<Record<string, unknown> & { __rowNum__: number }>(sheet, { header: "A", raw: false, defval: "" }).map((r) => ({ line: r.__rowNum__ + 1, cells: Object.values(r).map(String) }));
      };
      // The first sheet, unless it is a cover page and a later one has the column names.
      const sheets = wb.SheetNames.slice(0, 20).map((n) => linesOf(wb.Sheets[n]));
      const first = sheets.find((l) => l.some((x) => x.cells.some((c) => c.trim()))) ?? [];
      all = best(first) >= 2 ? first : sheets.reduce((a, b) => (best(b) >= 2 && best(b) > best(a) ? b : a), first);
    }
  } catch {
    return { ok: false, error: "unreadable" };
  }
  all = all.filter((l) => l.cells.some((c) => c.trim()));
  if (all.length > MAX_IMPORT_ROWS + HEADER_SEARCH_ROWS) return { ok: false, error: "too_many_rows" };
  const { above, ...t } = toRecords(all), encoding = content === "workbook" ? null : isUtf8(bytes) ? "utf-8" as const : "windows-1254" as const;
  if (t.rows.length > MAX_IMPORT_ROWS) return { ok: false, error: "too_many_rows" };
  return { ok: true, ext, ...t, source: { content, encoding, separator, above } };
}
