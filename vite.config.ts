import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  resolve: {
    alias: [
      { find: /^buffer$/, replacement: "buffer/" },
      { find: /^events$/, replacement: "events/" },
      { find: /^stream$/, replacement: "stream-browserify" },
      { find: /^process$/, replacement: "process/browser" },
    ],
  },
  plugins: [react()],
  // react-lib is a private repo, so CI cannot install it: the built site is committed and Pages only uploads it
  build: { outDir: "site", emptyOutDir: true },
  test: {
    // The app always runs mdb-reader's browser build (with the buffer polyfill); Node would pick its node build
    alias: [{ find: /^mdb-reader$/, replacement: fileURLToPath(new URL("./node_modules/mdb-reader/lib/browser/index.js", import.meta.url)) }],
    setupFiles: ["src/setupTests.ts"],
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/__fixtures__/**", "src/setupTests.ts", "src/main.tsx", "src/**/*.d.ts"],
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
    },
  },
});
