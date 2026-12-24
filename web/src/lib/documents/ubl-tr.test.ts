import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decimalToMinor, eInvoiceNumberYear, isValidTckn, isValidVkn } from "./tr-ids";
import { parseUblTr } from "./ubl-tr";
import { parseXmlDocument, suggestKind, toDraft, toProposal } from "./index";

const sample = readFileSync(join(__dirname, "../../../../samples/ornek-e-fatura.xml"), "utf8");
const ns = `xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"`;
const party = (name: string, id: string, scheme = "VKN") => `<cac:Party><cac:PartyIdentification><cbc:ID schemeID="${scheme}">${id}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>${name}</cbc:Name></cac:PartyName></cac:Party>`;

describe("Turkish identifiers and decimals", () => {
  it("validates VKN and TCKN check digits", () => {
    expect(isValidVkn("1234567890")).toBe(true);
    expect(isValidVkn("1111111114")).toBe(true);
    expect(isValidVkn("1111111111")).toBe(false);
    expect(isValidTckn("10000000146")).toBe(true);
    expect(isValidTckn("10000000147")).toBe(false);
    expect(isValidTckn("01234567890")).toBe(false);
  });
  it("reads e-Fatura numbers and converts decimals without float errors", () => {
    expect(eInvoiceNumberYear("ORN2026000000042")).toBe(2026);
    expect(eInvoiceNumberYear("FTR-42")).toBeNull();
    expect(decimalToMinor("27000.00")).toBe(2700000);
    expect(decimalToMinor("0.1")).toBe(10);
    expect(decimalToMinor("1180.005")).toBe(118001);
    expect(decimalToMinor("1.234,56")).toBeNull();
  });
});

describe("parseUblTr", () => {
  it("extracts header, parties, totals, taxes and lines from the sample e-Fatura", () => {
    const r = parseUblTr(sample);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const i = r.invoice;
    expect(i).toMatchObject({ profile: "TICARIFATURA", typeCode: "SATIS", number: "ORN2026000000042", uuid: "3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
      issueDate: "2026-11-20", dueDate: "2026-12-20", currency: "TRY", lineExtensionMinor: 2250000, taxMinor: 450000, payableMinor: 2700000, withholdingMinor: 0 });
    expect(i.supplier).toMatchObject({ name: "Örnek Bulut Hizmetleri A.Ş.", taxId: "1234567890", taxIdScheme: "VKN", taxOffice: "Kadıköy", city: "İstanbul" });
    expect(i.customer).toMatchObject({ name: "Deneme Lojistik Ltd. Şti.", taxId: "1111111114" });
    expect(i.lines).toHaveLength(2);
    expect(i.lines[0]).toMatchObject({ name: "Bulut sunucu kiralama (aylık)", quantity: 3, unitCode: "C62", unitPriceMinor: 500000, lineTotalMinor: 1500000, taxPercent: 20 });
    expect(i.taxes[0]).toMatchObject({ code: "0015", name: "KDV", percent: 20, taxMinor: 450000 });
    expect(i.iban).toBe("TR000000000000000000000000");
    expect(r.issues.filter((x) => x.severity !== "info")).toEqual([]);
  });

  it("rejects DOCTYPE/ENTITY declarations, non-XML and non-invoice XML", () => {
    expect(parseUblTr(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Invoice ${ns}/>`)).toMatchObject({ ok: false, error: "unsafe_xml" });
    expect(parseUblTr("Tarih;Tutar\n2026-01-01;5")).toMatchObject({ ok: false, error: "not_xml" });
    expect(parseUblTr(`<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"/>`)).toMatchObject({ ok: false, error: "not_ubl_invoice" });
  });

  it("handles e-Arşiv with a person buyer, withholding (tevkifat) and missing due date", () => {
    const xml = `<Invoice ${ns}><cbc:ProfileID>EARSIVFATURA</cbc:ProfileID><cbc:ID>ARS2026000000007</cbc:ID><cbc:UUID>not-a-uuid</cbc:UUID>
      <cbc:IssueDate>2026-10-05</cbc:IssueDate><cbc:InvoiceTypeCode>TEVKIFAT</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
      <cac:AccountingSupplierParty>${party("Satıcı Yazılım A.Ş.", "1234567890")}</cac:AccountingSupplierParty>
      <cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="TCKN">10000000146</cbc:ID></cac:PartyIdentification><cac:Person><cbc:FirstName>Ayşe</cbc:FirstName><cbc:FamilyName>Örnek</cbc:FamilyName></cac:Person></cac:Party></cac:AccountingCustomerParty>
      <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount></cac:TaxTotal>
      <cac:WithholdingTaxTotal><cbc:TaxAmount currencyID="TRY">140.00</cbc:TaxAmount></cac:WithholdingTaxTotal>
      <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="TRY">1000.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="TRY">1000.00</cbc:TaxExclusiveAmount>
      <cbc:TaxInclusiveAmount currencyID="TRY">1200.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="TRY">1060.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
      <cac:InvoiceLine><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="TRY">1000.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>Danışmanlık</cbc:Name></cac:Item></cac:InvoiceLine></Invoice>`;
    const r = parseUblTr(xml);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.invoice.customer).toMatchObject({ name: "Ayşe Örnek", taxIdScheme: "TCKN" });
    expect(r.invoice.withholdingMinor).toBe(14000);
    const codes = r.issues.map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["uuid_format", "due_date_absent", "withholding"]));
    expect(codes).not.toContain("payable_differs");
    const p = toProposal(r.invoice, "receivable")!;
    expect(p).toMatchObject({ partyName: "Ayşe Örnek", subtotalMinor: 100000, taxMinor: 6000, totalMinor: 106000, dueDate: "2026-11-04", dueDateAssumed: true });
  });

  it("flags inconsistent totals, unsupported currency, bad tax ids and return invoices", () => {
    const xml = `<Invoice ${ns}><cbc:ID>X1</cbc:ID><cbc:IssueDate>2026-10-05</cbc:IssueDate><cbc:InvoiceTypeCode>IADE</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>JPY</cbc:DocumentCurrencyCode>
      <cac:AccountingSupplierParty>${party("A", "1111111111")}</cac:AccountingSupplierParty><cac:AccountingCustomerParty>${party("B", "1234567890")}</cac:AccountingCustomerParty>
      <cac:TaxTotal><cbc:TaxAmount currencyID="JPY">10</cbc:TaxAmount></cac:TaxTotal>
      <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="JPY">100</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="JPY">150</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="JPY">150</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>`;
    const r = parseUblTr(xml);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const codes = r.issues.map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["number_format", "unsupported_currency", "vkn_checksum", "totals_inconsistent", "return_invoice"]));
    expect(toProposal(r.invoice, "payable")).toBeNull(); // unsupported currency → nothing to propose
    expect(toDraft(r.invoice, "payable").currency).toBeNull(); // the person has to decide
  });
});

describe("format detection and direction", () => {
  it("detects UBL-TR and suggests the side by tax id, then by name", () => {
    expect(parseXmlDocument(sample)?.ok).toBe(true);
    expect(parseXmlDocument("<html></html>")).toBeNull();
    const r = parseUblTr(sample);
    if (!r.ok) throw new Error("parse");
    expect(suggestKind(r.invoice, { name: "Bizim Şirket", taxId: "1111111114" })).toEqual({ kind: "payable", basis: "tax_id" });
    expect(suggestKind(r.invoice, { name: "Örnek Bulut Hizmetleri", taxId: null })).toEqual({ kind: "receivable", basis: "name" });
    expect(suggestKind(r.invoice, { name: "Başka Firma", taxId: null }).kind).toBeNull();
  });
});
