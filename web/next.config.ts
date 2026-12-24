import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

// The pages' Content-Security-Policy is not set here: it carries a per-request nonce and is added by
// src/proxy.ts (see src/lib/security/csp.ts). These headers are the same for every response.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The browser tests build a copy without Supabase settings next to the normal build (see playwright.config.ts).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Loaded by Node at run time, not bundled: they read their own data files (fonts, WebAssembly, language data)...
  serverExternalPackages: ["pdfjs-dist", "tesseract.js", "@napi-rs/canvas"],
  // ...which the deployment's file tracing cannot see from the imports.
  outputFileTracingIncludes: {
    "/api/documents": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/{standard_fonts,cmaps,wasm,iccs}/**",
      "./node_modules/tesseract.js/**/*.js", "./node_modules/tesseract.js-core/*lstm*", "./node_modules/@tesseract.js-data/{tur,eng}/4.0.0_best_int/*",
    ],
    "/api/documents/[id]/preview": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/{standard_fonts,cmaps,wasm,iccs}/**"],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // API routes skip the proxy and return JSON or file downloads, never pages: nothing may load from them.
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }] },
    ];
  },
};

export default nextConfig;
