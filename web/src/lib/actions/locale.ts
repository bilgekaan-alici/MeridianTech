"use server";
import { cookies } from "next/headers";

/** Stores the interface language. Read back by getDict() in lib/i18n/server.ts. */
export async function setLocale(locale: string): Promise<void> {
  if (locale !== "en" && locale !== "tr") return;
  (await cookies()).set("meridian_locale", locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}
