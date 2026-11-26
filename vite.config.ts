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
  test: {
    coverage: {
      include: ["src/core/diagnosis.ts", "src/core/validateFile.ts", "src/store/diagnosis.ts"],
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
    },
  },
});
