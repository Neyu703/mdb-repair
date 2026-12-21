import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll } from "vitest";
import { LANGUAGE_KEY, i18n, initI18n } from "./i18n";

// Only the jsdom tests render text; the others run in Node without a document
const inBrowser = typeof window !== "undefined";

// Every test renders in English; a test that switches the language is reset afterwards
beforeAll(async () => {
  if (!inBrowser) return;
  window.localStorage.removeItem(LANGUAGE_KEY);
  await initI18n();
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  if (!inBrowser) return;
  window.localStorage.removeItem(LANGUAGE_KEY);
  await i18n.changeLanguage("en");
});
