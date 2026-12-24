import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)),
    // Next resolves this marker package itself; outside a server bundle it only throws.
    "server-only": fileURLToPath(new URL("./test/empty.ts", import.meta.url)),
  } },
});
