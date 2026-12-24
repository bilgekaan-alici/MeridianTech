/**
 * Document intelligence entry point. Each format has its own reader returning
 * the same ExtractedInvoice shape: UBL-TR XML here, PDF and images in visual.ts.
 * ERP exports (Logo, Mikro, Paraşüt) could be added the same way; none is implemented.
 */
import { addDays } from "../finance/dates";
import { nameSimilarity } from "../reconciliation/matcher";
import { looksLikeUblInvoice, parseUblTr } from "./ubl-tr";
import type { ExtractedInvoice, InvoiceDraft, InvoiceProposal, ParseResult } from "./types";

/** XML documents. PDF and images go through visual.ts, which needs Node-only libraries. */
export function parseXmlDocument(text: string): ParseResult | null {
  return looksLikeUblInvoice(text) ? parseUblTr(text) : null;
}

/** Which side are we? Tax ID match is decisive; a strong name match is a suggestion; otherwise the user chooses. */
export function suggestKind(inv: ExtractedInvoice, org: { name: string; taxId: string | null }): { kind: "receivable" | "payable" | null; basis: "tax_id" | "name" | null } {
  if (org.taxId) {
    if (inv.supplier.taxId === org.taxId) return { kind: "receivable", basis: "tax_id" };
    if (inv.customer.taxId === org.taxId) return { kind: "payable", basis: "tax_id" };
  }
  const s = nameSimilarity(org.name, inv.supplier.name ?? ""), c = nameSimilarity(org.name, inv.customer.name ?? "");
  if (s >= 0.6 && s > c) return { kind: "receivable", basis: "name" };
  if (c >= 0.6 && c > s) return { kind: "payable", basis: "name" };
  return { kind: null, basis: null };
}

/**
 * Proposed invoice values. Withholding (tevkifat) invoices are recorded at the
 * amount actually payable by the counterparty, so cash forecasts are not
 * overstated; the withheld VAT stays visible in the extraction.
 */
export function toProposal(inv: ExtractedInvoice, kind: "receivable" | "payable", termsDays = 30): InvoiceProposal | null {
  const p = kind === "receivable" ? inv.customer : inv.supplier;
  const total = inv.payableMinor ?? inv.taxInclusiveMinor;
  const subtotal = inv.taxExclusiveMinor ?? inv.lineExtensionMinor;
  if (!inv.number || !p.name || !inv.issueDate || !inv.currency || total === null || subtotal === null) return null;
  const sub = Math.min(subtotal, total);
  return {
    number: inv.number, partyName: p.name, partyTaxId: p.taxId, issueDate: inv.issueDate,
    dueDate: inv.dueDate ?? addDays(inv.issueDate, termsDays), dueDateAssumed: !inv.dueDate,
    currency: inv.currency, subtotalMinor: sub, taxMinor: total - sub, totalMinor: total,
  };
}

/** Form values for a document with gaps: what was read, blanks for the rest. The person completes it. */
export function toDraft(inv: ExtractedInvoice, kind: "receivable" | "payable", termsDays = 30): InvoiceDraft {
  const p = kind === "receivable" ? inv.customer : inv.supplier;
  const total = inv.payableMinor ?? inv.taxInclusiveMinor, sub = inv.taxExclusiveMinor ?? inv.lineExtensionMinor;
  const subtotalMinor = total !== null && sub !== null ? Math.min(sub, total) : sub;
  return {
    number: inv.number, partyName: p.name, partyTaxId: p.taxId, issueDate: inv.issueDate,
    dueDate: inv.dueDate ?? (inv.issueDate ? addDays(inv.issueDate, termsDays) : null), dueDateAssumed: !inv.dueDate && !!inv.issueDate,
    currency: inv.currency, subtotalMinor, taxMinor: total !== null && subtotalMinor !== null ? total - subtotalMinor : inv.taxMinor,
  };
}
