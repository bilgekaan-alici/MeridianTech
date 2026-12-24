/**
 * UBL-TR 1.2 invoice reader (GİB e-Fatura and e-Arşiv Fatura share the UBL 2.1
 * Invoice schema). Reads the fields MeridianTech needs and reports anything
 * missing or inconsistent as issues. It does not verify the electronic
 * signature and does not query GİB — a parsed file is a claim, not proof.
 *
 * Safety: DOCTYPE/ENTITY declarations are rejected before parsing (no XXE or
 * entity expansion); entities are not processed; size is capped by the caller.
 */
import { XMLParser } from "fast-xml-parser";
import { CURRENCIES, type Currency } from "../finance/types";
import { decimalToMinor, eInvoiceNumberYear, isUuid, isValidTckn, isValidVkn } from "./tr-ids";
import type { ExtractedInvoice, ExtractedParty, ExtractionIssue, ParseResult } from "./types";

export const UBL_TR_PARSER_VERSION = "ubl-tr-reader-v1";
const UBL_INVOICE_NS = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
export const MAX_XML_BYTES = 5 * 1024 * 1024;

type Node = Record<string, unknown> | string | undefined | null;
const arr = <T = Node>(x: unknown): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? (x as T[]) : [x as T]);
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : Array.isArray(x) && x[0] && typeof x[0] === "object" ? (x[0] as Record<string, unknown>) : {});
function txt(x: unknown): string | null {
  if (x === undefined || x === null) return null;
  if (Array.isArray(x)) return txt(x[0]);
  if (typeof x === "object") return txt((x as Record<string, unknown>)["#text"]);
  const s = String(x).trim();
  return s.length ? s : null;
}
const attr = (x: unknown, name: string): string | null => {
  const o = Array.isArray(x) ? x[0] : x;
  return o && typeof o === "object" ? txt((o as Record<string, unknown>)[`@_${name}`]) : null;
};
const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : null);
const num = (s: string | null) => (s !== null && /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null);

/** Quick check used for format detection: a UBL Invoice root in the document. */
export function looksLikeUblInvoice(text: string): boolean {
  const head = text.slice(0, 4000);
  return head.includes(UBL_INVOICE_NS) && /<(\w+:)?Invoice[\s>]/.test(head);
}

function party(p: unknown): ExtractedParty {
  const P = obj(obj(p).Party);
  const ids = arr(P.PartyIdentification).map((pi) => ({ scheme: (attr(obj(pi).ID, "schemeID") ?? "").toUpperCase(), value: txt(obj(pi).ID) }));
  const vkn = ids.find((i) => i.scheme === "VKN")?.value ?? null;
  const tckn = ids.find((i) => i.scheme === "TCKN")?.value ?? null;
  const person = obj(P.Person);
  const personName = [txt(person.FirstName), txt(person.MiddleName), txt(person.FamilyName)].filter(Boolean).join(" ") || null;
  const addr = obj(P.PostalAddress);
  return {
    name: txt(obj(P.PartyName).Name) ?? personName,
    taxId: vkn ?? tckn,
    taxIdScheme: vkn ? "VKN" : tckn ? "TCKN" : null,
    taxOffice: txt(obj(obj(P.PartyTaxScheme).TaxScheme).Name),
    city: txt(addr.CityName),
    country: txt(obj(addr.Country).Name) ?? txt(obj(addr.Country).IdentificationCode),
  };
}

export function parseUblTr(text: string): ParseResult {
  const parserVersion = UBL_TR_PARSER_VERSION;
  if (text.length > MAX_XML_BYTES) return { ok: false, error: "too_large", parserVersion };
  const clean = text.replace(/^﻿/, "");
  if (!/^\s*</.test(clean)) return { ok: false, error: "not_xml", parserVersion };
  if (/<!DOCTYPE|<!ENTITY/i.test(clean)) return { ok: false, error: "unsafe_xml", parserVersion };
  if (!looksLikeUblInvoice(clean)) return { ok: false, error: "not_ubl_invoice", parserVersion };

  let doc: Record<string, unknown>;
  try {
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true, processEntities: false, parseTagValue: false, parseAttributeValue: false, trimValues: true });
    doc = parser.parse(clean, true) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "malformed", parserVersion };
  }
  const I = obj(doc.Invoice);
  if (!Object.keys(I).length) return { ok: false, error: "not_ubl_invoice", parserVersion };

  const issues: ExtractionIssue[] = [];
  const add = (field: string, code: string, severity: ExtractionIssue["severity"], params?: ExtractionIssue["params"]) => issues.push({ field, code, severity, params });

  const currencyRaw = txt(I.DocumentCurrencyCode)?.toUpperCase() ?? null;
  const currency = currencyRaw && (CURRENCIES as readonly string[]).includes(currencyRaw) ? (currencyRaw as Currency) : null;
  const money = (x: unknown, field: string) => {
    const v = decimalToMinor(txt(x));
    const c = attr(x, "currencyID");
    if (v !== null && c && currencyRaw && c.toUpperCase() !== currencyRaw) add(field, "amount_currency_differs", "warning", { currency: c });
    return v;
  };

  const T = obj(I.LegalMonetaryTotal);
  const taxTotals = arr(I.TaxTotal).map(obj);
  const taxes = taxTotals.flatMap((tt) => arr(tt.TaxSubtotal).map(obj)).map((st) => {
    const scheme = obj(obj(st.TaxCategory).TaxScheme);
    return { code: txt(scheme.TaxTypeCode), name: txt(scheme.Name), percent: num(txt(st.Percent)), taxableMinor: money(st.TaxableAmount, "taxes"), taxMinor: money(st.TaxAmount, "taxes") };
  });
  const sumOrNull = (xs: (number | null)[]) => (xs.length && xs.every((x) => x !== null) ? (xs as number[]).reduce((a, b) => a + b, 0) : null);
  const taxMinor = sumOrNull(taxTotals.map((tt) => money(tt.TaxAmount, "taxMinor")));
  const withholding = arr(I.WithholdingTaxTotal).map(obj);
  const withholdingMinor = withholding.length ? sumOrNull(withholding.map((w) => money(w.TaxAmount, "withholdingMinor"))) : 0;

  const pm = arr(I.PaymentMeans).map(obj);
  const pt = arr(I.PaymentTerms).map(obj);
  const dueRaw = txt(I.DueDate) ?? pm.map((p) => txt(p.PaymentDueDate)).find(Boolean) ?? pt.map((p) => txt(p.PaymentDueDate)).find(Boolean) ?? null;

  const lines = arr(I.InvoiceLine).map(obj).map((l) => ({
    name: txt(obj(l.Item).Name),
    quantity: num(txt(l.InvoicedQuantity)),
    unitCode: attr(l.InvoicedQuantity, "unitCode"),
    unitPriceMinor: money(obj(l.Price).PriceAmount, "lines"),
    lineTotalMinor: money(l.LineExtensionAmount, "lines"),
    taxPercent: num(txt(obj(arr(obj(l.TaxTotal).TaxSubtotal)[0]).Percent)),
  }));

  const inv: ExtractedInvoice = {
    format: "ubl-tr",
    profile: txt(I.ProfileID),
    typeCode: txt(I.InvoiceTypeCode)?.toUpperCase() ?? null,
    number: txt(I.ID),
    uuid: txt(I.UUID),
    issueDate: isoDate(txt(I.IssueDate)),
    dueDate: isoDate(dueRaw),
    dueDateSource: isoDate(dueRaw) ? "document" : null,
    currency, currencyRaw,
    documentExchangeRate: num(txt(obj(I.PricingExchangeRate).CalculationRate)),
    supplier: party(I.AccountingSupplierParty),
    customer: party(I.AccountingCustomerParty),
    lineExtensionMinor: money(T.LineExtensionAmount, "lineExtensionMinor"),
    allowanceMinor: money(T.AllowanceTotalAmount, "allowanceMinor"),
    taxExclusiveMinor: money(T.TaxExclusiveAmount, "taxExclusiveMinor"),
    taxMinor,
    withholdingMinor,
    taxInclusiveMinor: money(T.TaxInclusiveAmount, "taxInclusiveMinor"),
    payableMinor: money(T.PayableAmount, "payableMinor"),
    taxes, lines,
    iban: pm.map((p) => txt(obj(p.PayeeFinancialAccount).ID)).find(Boolean)?.replace(/\s+/g, "") ?? null,
    notes: arr(I.Note).map(txt).filter((n): n is string => !!n).slice(0, 20).map((n) => n.slice(0, 500)),
  };

  // ---- validation (issues are shown to the reviewer; nothing is auto-corrected)
  if (!inv.number) add("number", "missing", "error");
  else {
    const y = eInvoiceNumberYear(inv.number);
    if (y === null) add("number", "number_format", "warning");
    else if (inv.issueDate && Number(inv.issueDate.slice(0, 4)) !== y) add("number", "number_year", "warning", { year: y });
  }
  if (!inv.uuid) add("uuid", "missing", "warning");
  else if (!isUuid(inv.uuid)) add("uuid", "uuid_format", "warning");
  if (!inv.issueDate) add("issueDate", "missing", "error");
  if (!inv.dueDate) add("dueDate", "due_date_absent", "info");
  else if (inv.issueDate && inv.dueDate < inv.issueDate) add("dueDate", "due_before_issue", "error");
  if (!currencyRaw) add("currency", "missing", "error");
  else if (!currency) add("currency", "unsupported_currency", "error", { currency: currencyRaw });
  if (currency && currency !== "TRY" && !inv.documentExchangeRate) add("documentExchangeRate", "rate_absent", "info");
  for (const [k, p] of [["supplier", inv.supplier], ["customer", inv.customer]] as const) {
    if (!p.name) add(k, "missing_name", "error");
    if (!p.taxId) add(k, "missing_tax_id", "warning");
    else if (p.taxIdScheme === "VKN" && !isValidVkn(p.taxId)) add(k, "vkn_checksum", "warning", { value: p.taxId });
    else if (p.taxIdScheme === "TCKN" && !isValidTckn(p.taxId)) add(k, "tckn_checksum", "warning", { value: p.taxId });
  }
  if (inv.payableMinor === null && inv.taxInclusiveMinor === null) add("payableMinor", "missing", "error");
  for (const [k, v] of Object.entries({ lineExtensionMinor: inv.lineExtensionMinor, taxExclusiveMinor: inv.taxExclusiveMinor, taxMinor: inv.taxMinor, payableMinor: inv.payableMinor }))
    if (v !== null && v < 0) add(k, "negative", "error");
  const tol = Math.max(1, lines.length);
  const lineSum = sumOrNull(lines.map((l) => l.lineTotalMinor));
  if (lineSum !== null && inv.lineExtensionMinor !== null && Math.abs(lineSum - inv.lineExtensionMinor) > tol) add("lines", "lines_sum", "warning", { lines: lineSum, total: inv.lineExtensionMinor });
  if (inv.taxExclusiveMinor !== null && inv.taxMinor !== null && inv.taxInclusiveMinor !== null && Math.abs(inv.taxExclusiveMinor + inv.taxMinor - inv.taxInclusiveMinor) > tol)
    add("taxInclusiveMinor", "totals_inconsistent", "error");
  if (inv.taxInclusiveMinor !== null && inv.payableMinor !== null && Math.abs(inv.taxInclusiveMinor - (inv.withholdingMinor ?? 0) - inv.payableMinor) > tol + 100)
    add("payableMinor", "payable_differs", "warning", { expected: inv.taxInclusiveMinor - (inv.withholdingMinor ?? 0) });
  if (inv.typeCode === "IADE") add("typeCode", "return_invoice", "warning");
  if ((inv.withholdingMinor ?? 0) > 0) add("withholdingMinor", "withholding", "info");
  if (!lines.length) add("lines", "no_lines", "warning");
  return { ok: true, invoice: inv, issues, parserVersion };
}
