"use client";
import { useEffect, useState } from "react";
import { fill, type Dict } from "@/lib/i18n/dictionaries";
import { date, dateTime } from "@/lib/format";
import { OUNCE_GRAMS, REFRESH_MS, type Markets, type Part } from "@/lib/markets/types";
import { Card, Kpi, Table, Td } from "@/components/ui";

export function MarketBoard({ initial, t, locale }: { initial: Markets; t: Dict; locale: string }) {
  const [data, setData] = useState(initial);
  const [lost, setLost] = useState(false);
  const m = t.markets;
  useEffect(() => {
    let busy = false;
    const load = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const r = await fetch("/api/markets", { cache: "no-store", signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error();
        setData(await r.json()); setLost(false);
      } catch { setLost(true); } finally { busy = false; }
    };
    const timer = setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, []);

  const tag = locale === "tr" ? "tr-TR" : "en-US";
  const cash = (v: number | null, currency: string) => {
    if (v === null) return "—";
    const digits = v >= 1 ? 2 : 4;
    return new Intl.NumberFormat(tag, { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  };
  const rate = (v: number) => new Intl.NumberFormat(tag, { style: "currency", currency: "TRY", minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(v);
  const change = (v: number | null) => v === null ? <span className="text-muted">—</span>
    : <span className={v < 0 ? "text-neg" : v > 0 ? "text-pos" : ""}>{new Intl.NumberFormat(tag, { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }).format(v / 100)}</span>;

  const { crypto, metals, fx } = data;
  const usdTry = fx.state === "ok" ? fx.rows.find((r) => r.code === "USD")?.tryRate ?? null : null;
  const inTry = (usd: number) => (usdTry === null ? null : usd * usdTry);
  const gold = metals.state === "ok" ? metals.rows.find((r) => r.code === "XAU")?.usd ?? null : null;
  const btc = crypto.state === "ok" ? crypto.rows.find((r) => r.code === "BTC") ?? null : null;
  const eur = fx.state === "ok" ? fx.rows.find((r) => r.code === "EUR")?.tryRate ?? null : null;
  const names = m.names as Record<string, string>;

  const foot = (p: Part<unknown>, source: string, href: string, daily = false) => (
    <p className="mt-3 text-xs text-muted">
      {p.state === "ok" && <>{daily ? date(p.at, locale) : dateTime(p.at, locale)} · </>}
      {m.source}: <a href={href} target="_blank" rel="noreferrer" className="text-gold underline">{source}</a>
      {p.state === "ok" && p.stale && <span role="status" className="block text-warn">{m.stale}</span>}
    </p>
  );
  const missing = (p: Part<unknown>) => <p className="text-sm text-muted">{p.state === "off" ? m.off : m.down}</p>;

  return (
    <div className="space-y-6">
      {lost && <p role="status" className="rounded border border-line bg-surface-2 px-3 py-2 text-xs text-warn">{m.lost}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={names.USD} value={usdTry === null ? "—" : cash(usdTry, "TRY")} />
        <Kpi label={names.EUR} value={cash(eur, "TRY")} />
        <Kpi label={m.gramGold} value={cash(gold === null ? null : inTry(gold / OUNCE_GRAMS), "TRY")} />
        <Kpi label="Bitcoin" value={cash(btc?.usd ?? null, "USD")} sub={btc ? <>{change(btc.changePct)} · {m.day}</> : undefined} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={m.crypto} className="min-w-0">
          {crypto.state !== "ok" ? missing(crypto) : (
            <Table head={[m.coin, "USD", "TRY", m.day]}>
              {crypto.rows.map((r) => <tr key={r.code}><Td><span className="font-medium">{r.name}</span> <span className="text-xs text-muted">{r.code}</span></Td><Td>{cash(r.usd, "USD")}</Td><Td>{cash(inTry(r.usd), "TRY")}</Td><Td>{change(r.changePct)}</Td></tr>)}
            </Table>
          )}
          {foot(crypto, "CoinLore", "https://www.coinlore.com/")}
        </Card>
        <div className="min-w-0 space-y-6">
          <Card title={m.metals}>
            {metals.state !== "ok" ? missing(metals) : (
              <Table head={["", "USD", "TRY"]}>
                {metals.rows.flatMap((r) => [["ounce", r.usd], ["gram", r.usd / OUNCE_GRAMS]].map(([unit, usd]) => (
                  <tr key={`${r.code}-${unit}`}><Td><span className="font-medium">{names[r.code]}</span> <span className="text-xs text-muted">{unit === "ounce" ? m.ounce : m.gram}</span></Td><Td>{cash(usd as number, "USD")}</Td><Td>{cash(inTry(usd as number), "TRY")}</Td></tr>
                )))}
              </Table>
            )}
            <p className="mt-3 text-xs text-muted">{m.goldNote}</p>
            {foot(metals, "Gold-API", "https://gold-api.com/")}
          </Card>
          <Card title={m.fx}>
            {fx.state !== "ok" ? missing(fx) : (
              <Table head={[t.common.currency, "TRY", m.dayBefore]}>
                {fx.rows.map((r) => <tr key={r.code}><Td><span className="font-medium">{names[r.code]}</span> <span className="text-xs text-muted">{r.code}</span></Td><Td>{rate(r.tryRate)}</Td><Td>{change(r.changePct)}</Td></tr>)}
              </Table>
            )}
            <p className="mt-3 text-xs text-muted">{m.fxNote}</p>
            {foot(fx, "Frankfurter", "https://frankfurter.dev/", true)}
          </Card>
        </div>
      </div>
      <p className="text-xs text-muted">{fill(m.note, { s: REFRESH_MS / 1000 })}</p>
    </div>
  );
}
