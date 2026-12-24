"use client";
import { useEffect, useState } from "react";

/** Shown when a page fails to load, for example while the database cannot be reached. The details stay in the server log. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [tr] = useState(() => typeof document !== "undefined" && document.documentElement.lang === "tr");
  useEffect(() => { console.error(error.digest ?? "page error"); }, [error]);
  return (
    <main role="alert" className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-start justify-center gap-4 px-6">
      <h1 className="font-display text-3xl">{tr ? "Bu sayfa yüklenemedi" : "This page could not be loaded"}</h1>
      <p className="text-muted">{tr ? "Kayıtlarınızda bir değişiklik yapılmadı. Biraz sonra yeniden deneyin." : "Nothing was changed in your records. Try again in a moment."}</p>
      {error.digest && <p className="text-xs text-muted">{tr ? "Hata kodu" : "Error code"}: {error.digest}</p>}
      <button type="button" onClick={reset} className="rounded bg-gold px-4 py-2 text-sm font-medium text-navy">{tr ? "Yeniden dene" : "Try again"}</button>
    </main>
  );
}
