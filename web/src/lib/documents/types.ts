/**
 * Format-independent result of reading a financial document (UBL-TR XML, PDF text,
 * or a scan read with OCR). Nothing here is treated as verified data:
 * an extraction becomes an invoice only after a user reviews and confirms it.
 */
import type { Currency } from "../finance/types";

export type DocumentFormat = "ubl-tr" | "pdf" | "pdf-ocr" | "image-ocr";

export interface ExtractedParty {
  name: string | null;
  taxId: string | null;          // VKN (10) or TCKN (11) digits
  taxIdScheme: "VKN" | "TCKN" | null;
  taxOffice: string | null;
  city: string | null;
  country: string | null;
}

export interface ExtractedLine {
  name: string | null;
  quantity: number | null;
  unitCode: string | null;
  unitPriceMinor: number | null;
  lineTotalMinor: number | null;   // LineExtensionAmount (excl. tax)
  taxPercent: number | null;
}

export interface ExtractedTax { code: string | null; name: string | null; percent: number | null; taxableMinor: number | null; taxMinor: number | null }

export interface ExtractedInvoice {
  format: DocumentFormat;
  profile: string | null;            // TEMELFATURA, TICARIFATURA, EARSIVFATURA, IHRACAT, ...
  typeCode: string | null;           // SATIS, IADE, TEVKIFAT, ISTISNA, OZELMATRAH, IHRACKAYITLI
  number: string | null;
  uuid: string | null;               // ETTN
  issueDate: string | null;
  dueDate: string | null;
  dueDateSource: "document" | null;  // null = not present in the document
  currency: Currency | null;
  currencyRaw: string | null;
  documentExchangeRate: number | null; // CalculationRate stated on the invoice (informational)
  supplier: ExtractedParty;
  customer: ExtractedParty;
  lineExtensionMinor: number | null;
  allowanceMinor: number | null;
  taxExclusiveMinor: number | null;
  taxMinor: number | null;
  withholdingMinor: number | null;   // tevkifat (withheld VAT)
  taxInclusiveMinor: number | null;
  payableMinor: number | null;
  taxes: ExtractedTax[];
  lines: ExtractedLine[];
  iban: string | null;
  notes: string[];
  /** PDF and OCR only: reading score per field, 0..1. Not a probability and not a verification. */
  confidence?: Record<string, number>;
  /** PDF and OCR only: the text that was read, for the reviewer. */
  rawText?: string;
}

export type IssueSeverity = "error" | "warning" | "info";
export interface ExtractionIssue { field: string; code: string; severity: IssueSeverity; params?: Record<string, string | number> }

export type ParseError = "not_xml" | "unsafe_xml" | "not_ubl_invoice" | "malformed" | "too_large" | "encrypted" | "too_many_pages" | "no_text" | "ocr_failed";
export type ParseResult =
  | { ok: true; invoice: ExtractedInvoice; issues: ExtractionIssue[]; parserVersion: string }
  | { ok: false; error: ParseError; parserVersion: string };

/** Values proposed for the invoice record; the user can edit them before confirming. */
export interface InvoiceProposal {
  number: string;
  partyName: string;
  partyTaxId: string | null;
  issueDate: string;
  dueDate: string;
  dueDateAssumed: boolean;
  currency: Currency;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
}

/** Review form values; null = not found in the document. */
export type InvoiceDraft = { [K in "number" | "partyName" | "partyTaxId" | "issueDate" | "dueDate" | "currency" | "subtotalMinor" | "taxMinor"]: InvoiceProposal[K] | null } & { dueDateAssumed: boolean };
