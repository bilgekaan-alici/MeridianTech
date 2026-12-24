import { getDict } from "@/lib/i18n/server";
import { getMarkets } from "@/lib/markets/sources";
import { PageHeader } from "@/components/ui";
import { MarketBoard } from "./board";

export default async function MarketsPage() {
  const [{ t, locale }, data] = await Promise.all([getDict(), getMarkets()]);
  return (
    <>
      <PageHeader title={t.nav.markets} intro={t.markets.intro} />
      <MarketBoard initial={data} t={t} locale={locale} />
    </>
  );
}
