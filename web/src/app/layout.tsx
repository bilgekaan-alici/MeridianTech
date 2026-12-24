import type { Metadata } from "next";
import { Inter, Fraunces } from "next/font/google";
import { getLocale } from "@/lib/i18n/server";
import "./globals.css";

const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter" });
const display = Fraunces({ subsets: ["latin", "latin-ext"], variable: "--font-display", weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: "MeridianTech",
  description: "Collections and cash for small businesses.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale}>
      <body className={`${inter.variable} ${display.variable}`}>{children}</body>
    </html>
  );
}
