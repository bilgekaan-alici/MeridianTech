import { addDays } from "../finance/dates";

/** A made-up list, dated around today so that it always shows late and coming invoices. [customer, issued, due, total, paid, paid on] in days from today. */
const ROWS: [string, number, number, number, number?, number?][] = [
  ["Ege Lojistik A.Ş.", -140, -110, 86_000, 86_000, -78], ["Ege Lojistik A.Ş.", -105, -75, 148_500], ["Ege Lojistik A.Ş.", -60, -30, 64_250, 20_000, -12],
  ["Marmara Perakende", -90, -60, 42_000, 42_000, -58], ["Marmara Perakende", -45, -15, 96_400], ["Kuzey Yapı Malzemeleri", -130, -100, 31_750],
  ["Kuzey Yapı Malzemeleri", -80, -20, 27_900], ["Akdeniz Gıda Ltd. Şti.", -40, 5, 118_000], ["Akdeniz Gıda Ltd. Şti.", -70, -25, 52_300, 52_300, -24],
  ["Doruk Ambalaj", -35, -5, 18_600], ["Boğaz Otelcilik", -20, 25, 74_900], ["Anka Tekstil", -50, -42, 39_800],
];
export function sampleCsv(today: string): string {
  const d = (n: number) => addDays(today, n).split("-").reverse().join(".");
  return ["Fatura No;Müşteri;Fatura Tarihi;Vade Tarihi;Genel Toplam;Ödenen;Ödeme Tarihi", ...ROWS.map(([c, i, due, total, paid, on], n) => [`ORN-${101 + n}`, c, d(i), d(due), `${total},00`, paid ? `${paid},00` : "", on === undefined ? "" : d(on)].join(";"))].join("\r\n");
}
