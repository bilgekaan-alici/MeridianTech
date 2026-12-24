/** npm run db:types: writes src/lib/supabase/database.types.ts from supabase/migrations. No network, no live project. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const r = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "test/db/types.test.ts"], { cwd: root, stdio: "inherit", env: { ...process.env, WRITE_DB_TYPES: "1" } });
process.exitCode = r.status ?? 1;
