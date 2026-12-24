/** Display names for common transaction categories. Anything else is shown as the user entered it. */
const TR: Record<string, string> = {
  revenue: "Satış tahsilatı", payroll: "Maaş", rent: "Kira", infrastructure: "Altyapı", software: "Yazılım", marketing: "Pazarlama",
  travel: "Seyahat", insurance: "Sigorta", tax: "Vergi", contractors: "Dış hizmet", data: "Veri hizmetleri", utilities: "Faturalar ve aidat",
  uncategorized: "Kategorisiz", other: "Diğer", transfer: "Hesaplar arası transfer", loan: "Kredi", equity: "Sermaye", equipment: "Ekipman", interest: "Faiz", fees: "Banka masrafı",
};
export function categoryName(category: string, locale: string): string {
  const k = category.trim().toLowerCase();
  if (!k) return locale === "tr" ? "Kategorisiz" : "Uncategorized";
  if (locale === "tr" && TR[k]) return TR[k];
  return category.charAt(0).toLocaleUpperCase(locale === "tr" ? "tr" : "en") + category.slice(1);
}
