import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../report";
import type { TableReport } from "../report";
import { fakeReader } from "../__fixtures__/fakeReader";
import { isForbidden, namesCheck, needsBrackets } from "./names";

const table = (name: string, columns: string[] = []): TableReport => ({ name, columns, headerRows: 0, readRows: 0, error: null });
const run = (tables: TableReport[]) => namesCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}), options: DEFAULT_OPTIONS, tables }).findings ?? [];

describe("isForbidden", () => {
  it.each(["a.b", "Wow!", "[x]", "back`tick", " vorne", "hinten ", "tab\there", "x".repeat(65)])("lehnt „%s“ ab", (name) => {
    expect(isForbidden(name)).toBe(true);
  });

  it("lässt gewöhnliche Namen zu", () => {
    expect(isForbidden("Kunden Nr")).toBe(false);
    expect(isForbidden("x".repeat(64))).toBe(false);
  });
});

describe("needsBrackets", () => {
  it("verlangt Klammern bei Sonderzeichen, Ziffer am Anfang und reservierten Wörtern", () => {
    expect(needsBrackets("Kunden Nr")).toBe(true);
    expect(needsBrackets("Preis-€")).toBe(true);
    expect(needsBrackets("1Spalte")).toBe(true);
    expect(needsBrackets("Name")).toBe(true);
  });

  it("lässt Buchstaben, Ziffern, Unterstrich und Umlaute zu", () => {
    expect(needsBrackets("Straße_2")).toBe(false);
    expect(needsBrackets("_intern")).toBe(false);
  });
});

describe("namesCheck", () => {
  it("findet nichts bei sauberen Namen", () => {
    expect(run([table("Kunden", ["ID", "Straße"])])).toEqual([]);
  });

  it("meldet unzulässige und klammerpflichtige Tabellennamen", () => {
    expect(run([table("a.b"), table("Alte Daten")])).toMatchObject([
      { check: "names", severity: "warning", title: "Unzulässige Tabellennamen" },
      { severity: "info", title: "Tabellennamen brauchen Klammern" },
    ]);
  });

  it("meldet Spaltennamen je Tabelle", () => {
    const findings = run([table("T", ["ok", "x!", "Datum Neu", "Date"])]);
    expect(findings).toMatchObject([
      { severity: "warning", title: "Unzulässige Spaltennamen", table: "T" },
      { severity: "info", title: "Spaltennamen brauchen Klammern", table: "T" },
    ]);
    expect(findings[0].detail).toMatch(/^„x!“: /);
    expect(findings[1].detail).toMatch(/^„Datum Neu“ und „Date“: /);
  });

  it("meldet doppelte Tabellen- und Spaltennamen ohne Rücksicht auf Großschreibung", () => {
    const findings = run([table("Kunden", ["Nr", "NR", "nr"]), table("KUNDEN")]);
    expect(findings).toMatchObject([
      { severity: "error", title: "Tabellenname doppelt" },
      { severity: "error", title: "Spaltenname doppelt", table: "Kunden" },
    ]);
    expect(findings[0].detail).toMatch(/^„KUNDEN“ kommt/);
    expect(findings[1].detail).toMatch(/^„NR“ und „nr“ kommt/);
  });
});
