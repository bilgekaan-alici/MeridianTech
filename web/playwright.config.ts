import { defineConfig } from "@playwright/test";

const PORT = 3211;
// Empty values win over .env.local, so the tested copy runs on the fictional demo company and cannot reach the live
// database, the language model, the mail server or the payment provider.
const off = Object.fromEntries([
  "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ML_SERVICE_URL", "ML_SERVICE_TOKEN",
  "ANTHROPIC_API_KEY", "OLLAMA_MODEL", "SMTP_HOST", "SMTP_PASSWORD", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
].map((k) => [k, ""]).concat([["MARKET_DATA", "off"]]));

export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.e2e.ts",
  outputDir: "./test-results/demo",
  testIgnore: "signed-in/**", // these need the test project: npm run e2e:signed-in
  fullyParallel: true,
  workers: process.env.CI ? 2 : 8,
  forbidOnly: !!process.env.CI,
  timeout: 30_000,
  reporter: "line",
  use: { baseURL: `http://localhost:${PORT}`, channel: process.platform === "win32" ? "msedge" : undefined },
  webServer: {
    command: `npm run build && npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { ...off, NEXT_DIST_DIR: ".next-e2e" },
  },
});
