import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";

/**
 * Signed-in browser tests against the separate test project. Settings come from web/.env.e2e (not in Git).
 * They create users and records, so this file refuses to start on the project that the app itself uses.
 */
const PORT = 3212;
const read = (file: string): Record<string, string> => !existsSync(file) ? {} : Object.fromEntries(
  readFileSync(file, "utf8").split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
const e2e = { ...read(".env.e2e"), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("E2E_"))) } as Record<string, string>;
for (const k of ["E2E_SUPABASE_URL", "E2E_SUPABASE_ANON_KEY", "E2E_SETUP_SECRET"]) {
  if (!e2e[k]) throw new Error(`${k} is missing: see docs/KURULUM.md, \"Testler\"`);
  process.env[k] = e2e[k]; // the tests run in child processes and read it there
}
const app = [read(".env.local").NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL].filter(Boolean).map((u) => new URL(u!).host);
if (app.includes(new URL(e2e.E2E_SUPABASE_URL).host)) throw new Error("E2E_SUPABASE_URL is the app's own project. These tests write data: use a separate test project.");

const off = Object.fromEntries(["SUPABASE_SERVICE_ROLE_KEY", "ML_SERVICE_URL", "ML_SERVICE_TOKEN", "ANTHROPIC_API_KEY", "AI_MODEL", "SMTP_USER", "SMTP_PASSWORD", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"].map((k) => [k, ""]));

// Mail and AI go to the stand-ins in e2e/signed-in/stubs.mjs on this computer.
const local = { APP_URL: `http://localhost:${PORT}`, SMTP_HOST: "127.0.0.1", SMTP_PORT: "3214", EMAIL_FROM: "no-reply@e2e.meridian.test", AI_PROVIDER: "ollama", OLLAMA_BASE_URL: "http://127.0.0.1:3213", OLLAMA_MODEL: "stub-test:1b", MARKET_DATA: "http://127.0.0.1:3213/markets" };

export default defineConfig({
  testDir: "./e2e/signed-in",
  testMatch: "*.e2e.ts",
  outputDir: "./test-results/signed-in",
  fullyParallel: true,
  workers: 4, // six at once, several runs in a row, made the free test database cancel statements (2026-12-22)
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}`, channel: process.platform === "win32" ? "msedge" : undefined, screenshot: "only-on-failure" },
  webServer: [{ command: "node e2e/signed-in/stubs.mjs", url: "http://127.0.0.1:3213/mails", reuseExistingServer: false }, {
    command: `npm run build && npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { ...off, ...local, NEXT_PUBLIC_SUPABASE_URL: e2e.E2E_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: e2e.E2E_SUPABASE_ANON_KEY, NEXT_DIST_DIR: ".next-e2e-live" },
  }],
});
