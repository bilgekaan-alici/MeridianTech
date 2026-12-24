"use client";
import { useEffect, useState } from "react";
import type { Dict } from "@/lib/i18n/dictionaries";

type Shown = { page: number; url: string; pages: number } | { page: number; failed: true };

/** The original document as a picture, page by page. */
export function DocumentPreview({ id, pdf, t }: { id: string; pdf: boolean; t: Dict }) {
  const o = t.ocr;
  const [page, setPage] = useState(1);
  const [shown, setShown] = useState<Shown | null>(null);

  useEffect(() => {
    let url = "", gone = false;
    void (async () => {
      const res = await fetch(`/api/documents/${id}/preview?page=${page}`).catch(() => null);
      const blob = res?.ok ? await res.blob().catch(() => null) : null;
      if (gone) return;
      if (!res || !blob) { setShown({ page, failed: true }); return; }
      url = URL.createObjectURL(blob);
      setShown({ page, url, pages: Number(res.headers.get("x-pages")) || 1 });
    })();
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [id, page]);

  const ready = shown?.page === page ? shown : null;
  const pages = shown && "pages" in shown ? shown.pages : 1;
  const nav = "rounded border border-line px-2 py-1 text-xs disabled:opacity-40";
  return (
    <div>
      {pdf && pages > 1 && (
        <div className="mb-2 flex items-center gap-3 text-xs text-muted">
          <button type="button" className={nav} disabled={page <= 1} onClick={() => setPage(page - 1)}>{o.prev}</button>
          <span>{o.page.replace("{n}", String(page)).replace("{total}", String(pages))}</span>
          <button type="button" className={nav} disabled={page >= pages} onClick={() => setPage(page + 1)}>{o.next}</button>
        </div>
      )}
      <div tabIndex={0} className="max-h-[80vh] min-h-40 overflow-auto rounded border border-line bg-surface-2">
        {!ready && <p className="p-4 text-xs text-muted" role="status">{o.loading}</p>}
        {ready && "failed" in ready && <p className="p-4 text-xs text-neg" role="status">{o.previewFailed}</p>}
        {/* eslint-disable-next-line @next/next/no-img-element -- private, per-user picture from a blob: URL */}
        {ready && "url" in ready && <img src={ready.url} alt={t.docs.original} className="w-full bg-white" />}
      </div>
    </div>
  );
}
