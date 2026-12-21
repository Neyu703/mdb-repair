import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../report";
import { scanOf, values } from "../__fixtures__/fakeReader";
import type { FakeEntry } from "../__fixtures__/fakeReader";
import { isGarbledText, isImpossibleDate, valuesCheck } from "./values";

const run = (entry: FakeEntry) => valuesCheck.runTable?.(scanOf(entry), DEFAULT_OPTIONS) ?? [];

describe("isImpossibleDate", () => {
  it("erkennt ungültige Daten und Jahre außerhalb 100 bis 9999", () => {
    expect(isImpossibleDate(new Date(Number.NaN))).toBe(true);
    expect(isImpossibleDate(new Date("0050-01-01T00:00:00Z"))).toBe(true);
    expect(isImpossibleDate(new Date(Date.UTC(10000, 0, 1)))).toBe(true);
  });

  it("lässt gültige Daten und andere Werte durch", () => {
    expect(isImpossibleDate(new Date("1899-12-30T00:00:00Z"))).toBe(false);
    expect(isImpossibleDate(new Date("0100-01-01T00:00:00Z"))).toBe(false);
    expect(isImpossibleDate(null)).toBe(false);
    expect(isImpossibleDate("2026-01-01")).toBe(false);
  });
});

describe("isGarbledText", () => {
  it("erkennt Steuerzeichen und Ersatzzeichen", () => {
    expect(isGarbledText("Pumpe\u0000steht")).toBe(true);
    expect(isGarbledText("Dr\uFFFDck")).toBe(true);
    expect(isGarbledText("a\u001Fb")).toBe(true);
  });

  it("lässt Tab, Zeilenumbrüche, Umlaute und Nicht-Texte durch", () => {
    expect(isGarbledText("Zeile 1\r\nZeile 2\tÄÖÜß")).toBe(false);
    expect(isGarbledText(null)).toBe(false);
    expect(isGarbledText(5)).toBe(false);
  });
});

describe("valuesCheck", () => {
  it("findet nichts bei sauberen Werten", () => {
    expect(run({ columns: [{ name: "V", type: "datetime" }], rows: values(new Date("2026-01-01"), null) })).toEqual([]);
  });

  it("zählt unmögliche Daten und nennt die erste Zeile", () => {
    const rows = values(new Date("2026-01-01"), new Date(Number.NaN), new Date("0001-01-01T00:00:00Z"));
    const [finding] = run({ columns: [{ name: "V", type: "datetime" }], rows });
    expect(finding).toMatchObject({ check: "values", severity: "warning", title: "Unmögliches Datum", table: "T", column: "V" });
    expect(finding.detail).toContain("2 Werte sind betroffen, zuerst in Zeile 2.");
  });

  it("meldet Zeichensalat in Text- und Memospalten", () => {
    expect(run({ columns: [{ name: "V", type: "text" }], rows: values("ok", "x\u0001") })).toMatchObject([{ title: "Zeichensalat" }]);
    const [finding] = run({ columns: [{ name: "V", type: "memo" }], rows: values("\uFFFD") });
    expect(finding.detail).toContain("1 Wert ist betroffen, zuerst in Zeile 1.");
  });

  it("überspringt andere Typen und unlesbare Spalten", () => {
    expect(run({ columns: [{ name: "V", type: "long" }], rows: values(1) })).toEqual([]);
    expect(run({ columns: [{ name: "V", type: "text" }], rows: values("\u0000"), columnErrors: { V: new Error("weg") } })).toEqual([]);
  });

  it("beachtet rowLimit", () => {
    const scan = scanOf({ columns: [{ name: "V", type: "text" }], rows: values("ok", "\u0000") }, { rowLimit: 1 });
    expect(valuesCheck.runTable?.(scan, DEFAULT_OPTIONS)).toEqual([]);
  });
});
