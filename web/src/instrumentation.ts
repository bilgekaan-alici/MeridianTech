import type { Instrumentation } from "next";
import { logEvent } from "./lib/log";

/** Every error a request ends with, on the server. The route pattern is written, not the full address. */
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  const e = err as Error & { digest?: string; code?: string };
  logEvent("error", "request_failed", { method: request.method, route: context.routePath, type: context.routeType, name: e?.name, code: e?.code, digest: e?.digest, message: e?.message });
};
