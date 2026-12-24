import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores(["node_modules/**", ".next/**", ".next-e2e/**", ".next-e2e-live/**", "test-results/**", "playwright-report/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
