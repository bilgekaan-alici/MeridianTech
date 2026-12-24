"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  LayoutDashboard, Waves, Boxes, FlaskConical, ShieldAlert, Bot, Network, ArrowLeftRight, FileText, Users, Truck,
  FileBarChart, Upload, UserCog, Settings, CreditCard, Gauge, Menu, X, GitCompareArrows, PhoneCall, FileScan, CandlestickChart, ClipboardCheck, ShieldCheck, ChevronDown } from "lucide-react";
import type { Dict, Locale } from "@/lib/i18n/dictionaries";
import { cn } from "./ui";
import { OrgSwitcher } from "./team-forms";
import { setLocale } from "@/lib/actions/locale";
import { SignOutButton } from "./account-forms";

const NAV = [
  { group: "groupDaily", items: [
    ["/app", "dashboard", LayoutDashboard], ["/app/collections", "collections", PhoneCall], ["/app/customers", "customers", Users], ["/app/invoices", "invoices", FileText],
    ["/app/reconciliation", "reconciliation", GitCompareArrows], ["/app/cash-flow", "cashflow", Waves],
  ] },
  { group: "groupData", items: [
    ["/app/imports", "imports", Upload], ["/app/documents", "documents", FileScan], ["/app/transactions", "transactions", ArrowLeftRight], ["/app/suppliers", "suppliers", Truck],
  ] },
  { group: "groupReview", items: [["/app/results", "results", ClipboardCheck], ["/app/reports", "reports", FileBarChart], ["/app/risks", "risks", ShieldAlert]] },
  { group: "groupOrg", items: [["/app/team", "team", UserCog], ["/app/settings", "settings", Settings], ["/app/billing", "billing", CreditCard], ["/app/trust", "trust", ShieldCheck]] },
  // Closed until opened, or until one of its pages is shown.
  { group: "groupAdvanced", items: [
    ["/app/twin", "twin", Boxes], ["/app/scenarios", "scenarios", FlaskConical], ["/app/markets", "markets", CandlestickChart], ["/app/agents", "agents", Bot],
    ["/app/evidence", "evidence", Network], ["/app/models", "models", Gauge],
  ] },
] as const;

export function LocaleSwitch({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const set = (l: Locale) => start(async () => {
    await setLocale(l);
    router.refresh();
  });
  return (
    <div className="flex overflow-hidden rounded border border-line text-xs">
      {(["en", "tr"] as const).map((l) => (
        <button key={l} type="button" disabled={pending} onClick={() => set(l)} className={cn("px-2 py-1 uppercase", l === locale ? "bg-gold text-navy" : "opacity-80 hover:opacity-100")} aria-pressed={l === locale}>{l}</button>
      ))}
    </div>
  );
}

export function AppShell({ t, locale, orgName, isDemo, children, orgs = [], activeOrg = "", signedIn = false }: {
  t: Dict; locale: Locale; orgName: string; isDemo: boolean; children: React.ReactNode; orgs?: { orgId: string; name: string }[]; activeOrg?: string; signedIn?: boolean;
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (href: string) => (href === "/app" ? path === "/app" : path.startsWith(href));
  const nav = (
    <nav className="flex flex-col gap-5 px-3 py-4">
      {NAV.map((g) => {
        const label = "px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8e97ab]";
        const links = g.items.map(([href, key, Icon]) => {
          const active = isActive(href);
          return (
            <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={active ? "page" : undefined}
              className={cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px]", active ? "bg-white/8 text-[#ece7dc]" : "text-[#a7afc0] hover:bg-white/5 hover:text-[#ece7dc]")}>
              <Icon size={15} className={active ? "text-[#d4b67a]" : ""} />{t.nav[key]}
            </Link>
          );
        });
        if (g.group !== "groupAdvanced") return <div key={g.group}><div className={label}>{t.nav[g.group]}</div>{links}</div>;
        const inside = g.items.some(([href]) => isActive(href));
        return (
          <details key={`${g.group}-${inside}`} open={inside} className="group">
            <summary className={cn(label, "flex cursor-pointer list-none items-center justify-between hover:text-[#ece7dc] [&::-webkit-details-marker]:hidden")}>{t.nav[g.group]}<ChevronDown size={13} className="group-open:rotate-180" /></summary>
            {links}
          </details>
        );
      })}
    </nav>
  );
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="no-print hidden bg-[#0b1324] lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">
          <Link href="/" className="block border-b border-white/10 px-5 py-4">
            <div className="display text-lg tracking-[0.02em] text-[#d4b67a]">MeridianTech</div>
            <div className="truncate text-[11px] text-[#8e97ab]">{orgName}</div>
          </Link>
          {nav}
        </div>
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-[#0b1324] lg:hidden">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <span className="display tracking-[0.02em] text-[#d4b67a]">MeridianTech</span>
            <button aria-label={t.common.closeMenu} onClick={() => setOpen(false)} className="text-[#ece7dc]"><X size={20} /></button>
          </div>
          {nav}
        </div>
      )}
      <div className="min-w-0">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-bg/90 px-4 py-2.5 backdrop-blur lg:px-8">
          <button aria-label={t.common.openMenu} className="lg:hidden" onClick={() => setOpen(true)}><Menu size={20} /></button>
          {orgs.length > 1 ? <OrgSwitcher label={t.team.switchOrg} orgs={orgs} active={activeOrg} /> : <div className="truncate text-sm text-muted">{orgName}</div>}
          <div className="flex items-center gap-2">
            <LocaleSwitch locale={locale} />
            {signedIn && <SignOutButton t={t} />}
          </div>
        </header>
        {isDemo && <div className="no-print border-b border-line bg-gold-soft px-4 py-2 text-xs text-ink lg:px-8">{t.common.demoBanner}</div>}
        <main className="px-4 py-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
