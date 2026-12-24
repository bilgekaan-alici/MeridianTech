/**
 * Reads invoice fields from positioned text (PDF text or OCR) with rules: known Turkish and English labels, and the
 * value beside or below them. No model and no network. Each field gets a reading score (how directly the value was
 * found × how well the characters were read). The score is a ranking for the reviewer, not a probability, and no
 * score makes a value verified: a person confirms every document.
 */
import { CURRENCIES, type Currency } from "../finance/types";
import { diffDays, isValidISODate } from "../finance/dates";
import { eInvoiceNumberYear, isValidTckn, isValidVkn } from "./tr-ids";
import { fold, linesToText, type Cell, type Line } from "./layout";
import type { DocumentFormat, ExtractedInvoice, ExtractedLine, ExtractedParty, ExtractionIssue, ParseResult } from "./types";

export const TEXT_PARSER_VERSION = "invoice-text-1.0.0";
/** Below this score a field is marked for the reviewer. */
export const LOW_CONFIDENCE = 0.7;

// ------------------------------------------------------------------ values

const AMOUNT = /\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?(?![\d])|\d{1,3}(?: \d{3})+[.,]\d{2}(?!\d)|\d+[.,]\d{1,2}(?!\d)|\d+/g;

/** "1.234,56", "1,234.56", "1 234,56", "1.234" → minor units. A lone group of three digits after a separator is thousands. */
export function docAmount(raw: string): number | null {
  const s = raw.replace(/\s/g, "");
  const m = /^(\d+(?:[.,]\d{3})*)(?:([.,])(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const v = Number(m[1].replace(/[.,]/g, "")) * 100 + Number((m[3] ?? "").padEnd(2, "0") || 0);
  return Number.isSafeInteger(v) ? v : null;
}

/** The last amount in a text; percentages are skipped. */
function lastAmount(text: string): number | null {
  const t = text.replace(/%\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*%/g, " ").replace(/\d{1,4}[./-]\d{1,2}[./-]\d{2,4}/g, " ");
  const all = t.match(AMOUNT);
  return all ? docAmount(all[all.length - 1]) : null;
}
/** Only amounts written with cents: "(20)" next to a tax label is a rate whose % sign was lost. */
const lastDecimal = (text: string): number | null => (/\d[.,]\d{2}(?!\d)/.test(text) ? lastAmount(text) : null);

const MONTHS = ["ocak|january|jan", "subat|february|feb", "mart|march|mar", "nisan|april|apr", "mayis|may", "haziran|june|jun", "temmuz|july|jul", "agustos|august|aug", "eylul|september|sept|sep", "ekim|october|oct", "kasim|november|nov", "aralik|december|dec"];
const month = (s: string) => MONTHS.findIndex((m) => new RegExp(`^(?:${m})$`).test(s)) + 1;
const iso = (y: number, m: number, d: number) => {
  const v = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isValidISODate(v) ? v : null;
};

/** Day first, as in Türkiye and Europe. `ambiguous`: written with slashes and also valid as month/day. */
export function docDate(raw: string): { date: string; ambiguous: boolean } | null {
  const s = fold(raw);
  let m = /(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(s);
  if (m) { const d = iso(+m[1], +m[2], +m[3]); return d ? { date: d, ambiguous: false } : null; }
  m = /(?<!\d)(\d{1,2})\s?([./-])\s?(\d{1,2})\s?[./-]\s?(\d{4})(?!\d)/.exec(s);
  if (m) {
    const dm = iso(+m[4], +m[3], +m[1]), md = iso(+m[4], +m[1], +m[3]);
    if (dm) return { date: dm, ambiguous: m[2] === "/" && !!md && md !== dm };
    return m[2] === "/" && md ? { date: md, ambiguous: false } : null;
  }
  m = /(?<!\d)(\d{1,2})\.?\s+([a-z]+)\.?,?\s+(\d{4})/.exec(s);
  if (m && month(m[2])) { const d = iso(+m[3], month(m[2]), +m[1]); return d ? { date: d, ambiguous: false } : null; }
  m = /([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/.exec(s);
  if (m && month(m[1])) { const d = iso(+m[3], month(m[1]), +m[2]); return d ? { date: d, ambiguous: false } : null; }
  return null;
}

/** TR IBAN with the ISO 13616 check. */
export function findIban(text: string): string | null {
  for (const m of text.toUpperCase().matchAll(/TR\s?\d{2}(?:\s?\d){22}/g)) {
    const v = m[0].replace(/\s/g, "");
    let r = 0;
    for (const ch of v.slice(4) + "2927" + v.slice(2, 4)) r = (r * 10 + Number(ch)) % 97; // T=29, R=27
    if (r === 1) return v;
  }
  return null;
}

const CURRENCY_MARKS: [string, RegExp][] = [
  ["TRY", /₺|\btry\b|\btl\b|turk lirasi/g], ["EUR", /€|\beur\b|\beuro\b/g], ["GBP", /£|\bgbp\b/g], ["USD", /\$|\busd\b|us dollar/g],
];
const marks = (text: string) => CURRENCY_MARKS.map(([c, re]) => [c, (fold(text).match(re) ?? []).length] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);

// ------------------------------------------------------------------ label search

interface Hit<T> { value: T; conf: number; line: number; cell: Cell }

const overlaps = (a: Cell, b: Cell) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0 || Math.abs(a.x0 - b.x0) < 0.02;

/** Every place where `label` starts a cell and `read` accepts the text after it, beside it or just below it. */
function find<T>(lines: Line[], label: RegExp, read: (s: string) => T | null, below = true): Hit<T>[] {
  const hits: Hit<T>[] = [];
  const re = new RegExp(`^(?:${label.source})(?![a-z])\\s*[:#.\\-]*\\s*`);
  lines.forEach((l, i) => l.cells.forEach((c, k) => {
    const m = re.exec(fold(c.text));
    if (!m) return;
    const push = (cell: Cell, text: string, base: number) => {
      const value = read(text);
      if (value === null) return false;
      hits.push({ value, conf: base * cell.conf, line: i, cell });
      return true;
    };
    const rest = c.text.slice(m[0].length).trim();
    if (rest && push(c, rest, 0.95)) return;
    for (const n of l.cells.slice(k + 1)) if (push(n, n.text.replace(/^[:\s]+/, ""), 0.95)) return;
    if (!below) return;
    for (const l2 of lines.slice(i + 1, i + 3)) {
      if (l2.page !== l.page) return;
      for (const n of l2.cells) if (overlaps(c, n) && push(n, n.text, 0.8)) return;
    }
  }));
  return hits;
}

const ANY_LABEL = /^(fatura|invoice|belge|tarih|date|vade|due|son odeme|vkn|tckn|vergi|tax|vat|kdv|iban|tel|fax|faks|e-?posta|e-?mail|adres|address|www|http|mersis|ticaret sicil|ettn|senaryo|toplam|total|ara toplam|subtotal|sayfa|page|siparis|order|irsaliye|po |musteri no|customer (no|id)|odeme|payment|banka|bank|para birimi|currency)/;
const TITLE = /^(e-?fatura|e-?arsiv( fatura)?|fatura|invoice|tax invoice|commercial invoice|proforma.*|original|copy|suret|asli gibidir)$/;
const isName = (s: string): string | null => {
  const f = fold(s);
  return s.length >= 3 && s.length <= 200 && (s.match(/\p{L}/gu) ?? []).length >= 3 && !ANY_LABEL.test(f) && !TITLE.test(f) && !docDate(s) ? s : null;
};
const NUMBER = (s: string): string | null => {
  const m = /^[A-Z0-9][A-Z0-9\-/._]{0,39}/i.exec(s.trim());
  // a short number with words after it is an address or a date, not an invoice number
  return m && /\d/.test(m[0]) && !docDate(m[0]) && (m[0].length === s.trim().length || m[0].length >= 4) ? m[0].replace(/[._\-/]+$/, "") : null;
};

// ------------------------------------------------------------------ lines table

const COLUMNS: [keyof ExtractedLine | "skip", RegExp][] = [
  ["lineTotalMinor", /^(mal hizmet tutari|satir toplami|tutar(i)?|line total|amount|total|toplam)$/],
  ["unitPriceMinor", /^(birim fiyat(i)?|unit price|price|rate|fiyat)$/],
  ["quantity", /^(miktar|adet|qty|quantity|hours|saat)$/],
  ["taxPercent", /^(kdv orani|kdv ?%|kdv|% ?kdv|vat ?%?|tax ?%|vat rate)$/],
  ["name", /^(mal hizmet|mal \/ hizmet( aciklamasi)?|mal hizmet cinsi|aciklama|urun( adi)?|hizmet|description|item|product|service)s?$/],
  ["skip", /^(sira( no)?|no|#|kdv tutari|iskonto.*|discount|birim|unit|diger vergiler)$/],
];
const TOTALS = /^(ara toplam|mal hizmet toplam|toplam|sub ?total|net total|total|genel toplam|odenecek|hesaplanan|vergiler|matrah|kdv|vat|tax|amount due)/;

function readTable(lines: Line[]): ExtractedLine[] {
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].cells.map((c) => ({ c, col: COLUMNS.find(([, re]) => re.test(fold(c.text).replace(/[.:]$/, "")))?.[0] })).filter((h) => h.col);
    const has = (k: string) => head.some((h) => h.col === k);
    if (!has("name") || !has("lineTotalMinor") || head.length < 3) continue;
    const out: ExtractedLine[] = [];
    for (const l of lines.slice(i + 1, i + 301)) {
      if (TOTALS.test(fold(l.cells[0].text))) break;
      const row: ExtractedLine = { name: null, quantity: null, unitCode: null, unitPriceMinor: null, lineTotalMinor: null, taxPercent: null };
      for (const c of l.cells) {
        const gap = (h: Cell) => Math.max(0, Math.max(h.x0, c.x0) - Math.min(h.x1, c.x1));
        const h = head.reduce((a, b) => (gap(b.c) < gap(a.c) ? b : a));
        if (h.col === "name") row.name = row.name ? `${row.name} ${c.text}` : c.text;
        else if (h.col === "quantity") {
          const m = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(c.text);
          if (m) { row.quantity = Number(m[1].replace(",", ".")); row.unitCode = m[2] || null; }
        } else if (h.col === "taxPercent") {
          const m = /\d+(?:[.,]\d+)?/.exec(c.text);
          if (m) row.taxPercent = Number(m[0].replace(",", "."));
        } else if (h.col === "unitPriceMinor" || h.col === "lineTotalMinor") row[h.col] = lastAmount(c.text);
      }
      if (row.lineTotalMinor !== null) out.push(row);
      else if (out.length && row.name && l.cells.length === 1) out[out.length - 1].name = `${out[out.length - 1].name ?? ""} ${row.name}`.trim().slice(0, 300); // wrapped description
      if (out.length >= 200) break;
    }
    if (out.length) return out;
  }
  return [];
}

// ------------------------------------------------------------------ the reader

const CUSTOMER = /sayin|alici(?: bilgileri)?|musteri(?: adi| unvani| bilgileri)?|bill(?:ed)? to|invoice(?:d)? to|customer(?: name)?|buyer|client/;
const SUPPLIER = /satici(?: bilgileri| unvani)?|duzenleyen|supplier(?: name)?|seller|vendor|from|issued by/;
const TOTAL_LABELS: RegExp[] = [
  /odenecek(?: toplam)?(?: tutar)?/, /(?:total )?(?:amount|balance) due|total due|total payable/, /genel toplam(?: tutar)?|grand total|invoice total|total amount/,
  /vergiler dahil toplam(?: tutar)?|kdv dahil(?: toplam)?(?: tutar)?|total (?:incl\.?|including)(?: vat| tax)?/, /total|toplam(?: tutar)?/,
];

export function parseInvoiceLines(lines: Line[], format: Exclude<DocumentFormat, "ubl-tr">, engine = ""): ParseResult {
  const parserVersion = TEXT_PARSER_VERSION + (engine ? `+${engine}` : "");
  const text = linesToText(lines);
  if ((text.match(/[\p{L}\d]/gu) ?? []).length < 10) return { ok: false, error: "no_text", parserVersion };
  const issues: ExtractionIssue[] = [];
  const add = (field: string, code: string, severity: ExtractionIssue["severity"], params?: ExtractionIssue["params"]) => issues.push({ field, code, severity, params });
  const conf: Record<string, number> = {};
  const best = <T>(hits: Hit<T>[]) => hits.reduce<Hit<T> | null>((a, b) => (!a || b.conf > a.conf ? b : a), null);
  const take = <T>(field: string, hit: Hit<T> | null): T | null => { if (hit) conf[field] = hit.conf; return hit?.value ?? null; };
  const avg = lines.flatMap((l) => l.cells).reduce((s, c, _i, a) => s + c.conf / a.length, 0);

  // number
  const gib = /(?<![A-Z0-9])[A-Z0-9]{3}20\d{2}\d{9}(?!\d)/.exec(text)?.[0] ?? null;
  let number = take("number", best(find(lines, /fatura (?:no|numarasi|nr)|belge no|invoice (?:no|number|num|nr|id)|invoice #/, NUMBER)) ?? best(find(lines, /invoice|fatura/, NUMBER, false)));
  if (gib && eInvoiceNumberYear(gib) && number !== gib) { number = gib; conf.number = 0.9 * avg; }
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(text)?.[0].toLowerCase() ?? null;

  // dates
  const issue = best(find(lines, /fatura tarihi|duzenle(?:n)?me tarihi|invoice date|issue date|date of issue|issued(?: on)?|tarih|date/, docDate));
  const due = best(find(lines, /son odeme(?: tarihi)?|vade(?: tarihi)?|due date|payment due(?: date)?|due(?: on)?|pay by/, docDate));
  for (const [f, h] of [["issueDate", issue], ["dueDate", due]] as const) {
    if (!h) continue;
    conf[f] = h.conf;
    if (h.value.ambiguous) { conf[f] = Math.min(conf[f], 0.5); add(f, "ambiguous_date", "warning"); }
  }
  const issueDate = issue?.value.date ?? null, dueDate = due?.value.date ?? null;

  // amounts: the totals block is at the end, so the last match of a label wins
  const money = (label: RegExp) => { const h = find(lines, label, lastDecimal, false); return h.length ? h : find(lines, label, lastAmount, false); };
  let total: Hit<number> | null = null;
  for (const l of TOTAL_LABELS) if ((total = money(l).at(-1) ?? null)) break;
  const inclusive = money(TOTAL_LABELS[3]).at(-1) ?? null;
  const sub = money(/ara toplam|mal hizmet toplam(?: tutar)?i?|kdv matrahi|matrah|toplam \(?kdv haric\)?|sub ?-?total|net (?:total|amount)|total excl\.?(?:uding)?(?: vat| tax)?/).at(-1) ?? null;
  const withheld = money(/(?:hesaplanan )?kdv tevkifat[a-z]*(?: tutari)?|tevkifat tutari/).at(-1) ?? null;
  const taxTotal = money(/toplam kdv|kdv toplam[i]?|kdv tutari|total (?:vat|tax)/).at(-1) ?? null;
  const taxRows = money(/hesaplanan (?:kdv|katma deger vergisi)(?! tevkifat)|hesaplanan gercek usulde katma deger vergisi|kdv(?! tevkifat| matrah| dahil| haric| orani| toplam| tutari)|(?:sales )?tax(?! (?:id|no|number|invoice|office))|vat(?! (?:id|no|number|reg))/)
    .filter((h) => !total || h.line <= total.line + 1);
  const tax = taxTotal ?? (taxRows.length ? { ...taxRows[0], value: taxRows.reduce((s, h) => s + h.value, 0), conf: Math.min(...taxRows.map((h) => h.conf)) } : null);
  const payableMinor = take("total", total);
  let taxExclusiveMinor = take("subtotal", sub), taxMinor = take("tax", tax);
  const withholdingMinor = withheld?.value ?? null;
  const gross = inclusive?.value ?? (payableMinor !== null ? payableMinor + (withholdingMinor ?? 0) : null);
  if (gross !== null) {
    if (taxExclusiveMinor !== null && taxMinor !== null) {
      if (Math.abs(taxExclusiveMinor + taxMinor - gross) > 2) {
        add("total", "totals_inconsistent", "error");
        for (const k of ["total", "subtotal", "tax"]) conf[k] = Math.min(conf[k] ?? 1, 0.4);
      }
    } else if (taxExclusiveMinor === null && taxMinor !== null && taxMinor < gross) { taxExclusiveMinor = gross - taxMinor; conf.subtotal = 0.5 * (conf.tax ?? 1); add("subtotal", "derived", "warning"); }
    else if (taxMinor === null && taxExclusiveMinor !== null && taxExclusiveMinor <= gross) { taxMinor = gross - taxExclusiveMinor; conf.tax = 0.5 * (conf.subtotal ?? 1); add("tax", "derived", "warning"); }
  }

  // currency: the mark next to the total, otherwise the most frequent one
  const near = total ? marks(lines[total.line].cells.map((c) => c.text).join(" ")) : [];
  const anywhere = marks(text);
  const currencyRaw = near[0]?.[0] ?? anywhere[0]?.[0] ?? null;
  if (currencyRaw) conf.currency = (near.length ? 0.95 : anywhere.length === 1 ? 0.8 : 0.5) * avg;
  const currency = currencyRaw && (CURRENCIES as readonly string[]).includes(currencyRaw) ? (currencyRaw as Currency) : null;

  // parties
  const cust = find(lines, CUSTOMER, isName)[0] ?? null;
  let supp = find(lines, SUPPLIER, isName)[0] ?? null;
  if (!supp) {
    for (const [i, l] of lines.slice(0, 15).entries()) {
      const c = l.cells.find((x) => isName(x.text) && x !== cust?.cell && !new RegExp(`^(?:${CUSTOMER.source})(?![a-z])`).test(fold(x.text)));
      if (c) { supp = { value: c.text, conf: 0.55 * c.conf, line: i, cell: c }; break; }
    }
  }
  const blank = (): ExtractedParty => ({ name: null, taxId: null, taxIdScheme: null, taxOffice: null, city: null, country: null });
  const supplier = blank(), customer = blank();
  supplier.name = take("supplier", supp)?.slice(0, 200) ?? null;
  customer.name = take("customer", cust)?.slice(0, 200) ?? null;
  const ids = find(lines, /(?:[a-z .]{0,40}v\.?d\.?\s*)?(?:vkn|tckn|vkn ?\/ ?tckn|vergi (?:kimlik )?(?:no|numarasi)|vergi no|tax (?:id|no|number)|vat (?:id|no|number))(?: no)?/, (s) => /(?<!\d)\d{10,11}(?!\d)/.exec(s.replace(/(?<=\d) (?=\d)/g, ""))?.[0] ?? null);
  for (const h of ids) {
    const toCustomer = !!cust && h.line >= cust.line && Math.abs(h.cell.x0 - cust.cell.x0) < 0.25 && (!supp || supp.line < cust.line || Math.abs(h.cell.x0 - supp.cell.x0) > Math.abs(h.cell.x0 - cust.cell.x0));
    const [p, f] = toCustomer ? [customer, "customerTaxId"] as const : [supplier, "supplierTaxId"] as const;
    if (p.taxId) continue;
    p.taxId = h.value;
    p.taxIdScheme = h.value.length === 10 ? "VKN" : "TCKN";
    conf[f] = h.conf;
    if (!(h.value.length === 10 ? isValidVkn(h.value) : isValidTckn(h.value))) {
      conf[f] = Math.min(conf[f], 0.3);
      add(f, h.value.length === 10 ? "vkn_checksum" : "tckn_checksum", "warning", { value: h.value });
    }
  }

  // checks
  const rows = readTable(lines);
  for (const [f, v] of [["number", number], ["issueDate", issueDate], ["total", payableMinor], ["currency", currencyRaw], ["supplier", supplier.name], ["customer", customer.name]] as const) if (v === null) add(f, "missing", "error");
  if (issueDate && dueDate && diffDays(dueDate, issueDate) < 0) add("dueDate", "due_before_issue", "error");
  if (!dueDate) add("dueDate", "due_date_absent", "info");
  const sum = rows.reduce((s, r) => s + (r.lineTotalMinor ?? 0), 0);
  if (rows.length && taxExclusiveMinor !== null && Math.abs(sum - taxExclusiveMinor) > rows.length && (gross === null || Math.abs(sum - gross) > rows.length)) add("lines", "lines_sum", "warning", { lines: sum, total: taxExclusiveMinor });
  if ((withholdingMinor ?? 0) > 0) add("withholding", "withholding", "info");
  for (const [f, c] of Object.entries(conf)) {
    conf[f] = Math.round(Math.max(0, Math.min(1, c)) * 100) / 100;
    if (conf[f] < LOW_CONFIDENCE && !issues.some((i) => i.field === f)) add(f, "low_confidence", "warning", { score: Math.round(conf[f] * 100) });
  }

  const invoice: ExtractedInvoice = {
    format, profile: null, typeCode: null, number, uuid, issueDate, dueDate, dueDateSource: dueDate ? "document" : null, currency, currencyRaw, documentExchangeRate: null,
    supplier, customer, lineExtensionMinor: null, allowanceMinor: null, taxExclusiveMinor, taxMinor, withholdingMinor, taxInclusiveMinor: gross, payableMinor,
    taxes: [], lines: rows, iban: findIban(text), notes: [], confidence: conf, rawText: text.slice(0, 20_000),
  };
  return { ok: true, invoice, issues, parserVersion };
}
