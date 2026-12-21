import { describe, expect, it } from "vitest";
import de from "./de.json";
import en from "./en.json";

const sources = import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "!../**/*.test.*", "!../**/*.d.ts", "!../**/__fixtures__/**", "!../setupTests.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const catalogEn: Record<string, string> = en;
const catalogDe: Record<string, string> = de;

const placeholders = (text: string): string[] => [...text.matchAll(/\{\{\s*(\w+)/g)].map((match) => match[1]).sort();
const tags = (text: string): string[] => [...text.matchAll(/<\/?(\w+)>/g)].map((match) => match[1]).sort();
const hasKey = (key: string): boolean => key in catalogEn || `${key}_one` in catalogEn || `${key}_other` in catalogEn;

describe("catalogs", () => {
  it("define the same keys in English and German", () => {
    expect(Object.keys(catalogDe).sort()).toEqual(Object.keys(catalogEn).sort());
  });

  it("use the same placeholders and tags per key in both languages", () => {
    for (const [key, text] of Object.entries(catalogEn)) {
      expect({ key, placeholders: placeholders(catalogDe[key]) }).toEqual({ key, placeholders: placeholders(text) });
      expect({ key, tags: tags(catalogDe[key]) }).toEqual({ key, tags: tags(text) });
    }
  });

  it("have no empty texts", () => {
    for (const catalog of [catalogEn, catalogDe]) {
      for (const [key, text] of Object.entries(catalog)) expect({ key, empty: text.trim() === "" }).toEqual({ key, empty: false });
    }
  });

  it("contain every key the source code asks for", () => {
    const calls = /\b(message|t)\(\s*["']([a-zA-Z][\w.]*)["']|i18nKey=["']([a-zA-Z][\w.]*)["']/g;
    const missing: string[] = [];
    let checked = 0;
    for (const [file, text] of Object.entries(sources)) {
      for (const match of text.matchAll(calls)) {
        const key = match[2] ?? match[3];
        checked++;
        if (!hasKey(key)) missing.push(`${file}: ${key}`);
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });
});
