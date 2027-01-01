import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  plugins: [react()],
  // react-lib is a private repo, so CI cannot install it: the built site is committed and Pages only uploads it
  build: { outDir: "site", emptyOutDir: true },
  test: {
    setupFiles: ["src/setupTests.ts"],
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/__fixtures__/**", "src/setupTests.ts", "src/main.tsx", "src/**/*.d.ts", "src/wasm/**"],
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
    },
  },
});
