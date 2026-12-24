import { NextResponse } from "next/server";
import { getMarkets } from "@/lib/markets/sources";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public prices only, shared by everyone and cached on the server; nothing here belongs to a company. */
export async function GET() {
  return NextResponse.json(await getMarkets(), { headers: { "Cache-Control": "no-store" } });
}
