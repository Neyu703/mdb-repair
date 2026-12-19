import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../report";
import { scanOf } from "../__fixtures__/fakeReader";
import { tableReport, tablesCheck } from "./tables";
import type { TableScan } from "./types";

const run = (scan: TableScan) => tablesCheck.runTable?.(scan, DEFAULT_OPTIONS) ?? [];
const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ A: index }));

describe("tablesCheck", () => {
  it("findet nichts bei einer vollständig lesbaren Tabelle", () => {
    expect(run(scanOf({ columns: ["A"], rows: rows(2) }))).toEqual([]);
  });

  it("meldet fehlende Zeilen als Fehler", () => {
    const [finding] = run(scanOf({ columns: ["A"], rowCount: 5, rows: rows(2) }));
    expect(finding).toMatchObject({ check: "tables", severity: "error", title: "Zeilen fehlen", table: "T" });
    expect(finding.detail).toContain("5 Zeilen, lesbar sind nur 2. 3 Zeilen stecken");
    expect(run(scanOf({ columns: ["A"], rowCount: 2, rows: rows(1) }))[0].detail).toContain("1 Zeile steckt");
  });

  it("warnt bei mehr lesbaren Zeilen als im Kopf", () => {
    expect(run(scanOf({ columns: ["A"], rowCount: 1, rows: rows(3) }))).toMatchObject([{ severity: "warning", title: "Zeilenzahl im Tabellenkopf veraltet" }]);
  });

  it("meldet unlesbare Definitionen und Daten mit Erklärung", () => {
    expect(run(scanOf({ tableError: new Error("Could not find table definition page") }))).toMatchObject([
      { severity: "error", title: "Tabellendefinition nicht lesbar" },
    ]);
    const [finding] = run(scanOf({ columns: ["A"], dataError: new Error("Data page 7 does not belong to table T") }));
    expect(finding).toMatchObject({ severity: "error", title: "Tabelle nicht lesbar" });
    expect(finding.detail).toContain("abbrechen");
    expect(finding.detail).toContain("(Meldung: Data page 7 does not belong to table T)");
  });

  it("meldet nicht unterstützte Spaltentypen nur als Warnung", () => {
    const [finding] = run(scanOf({ tableError: new Error("Unsupported column type") }));
    expect(finding.severity).toBe("warning");
    expect(finding.detail).not.toContain("abbrechen");
  });
});

describe("tableReport", () => {
  it("übernimmt gelesene Zeilen und fehlende Zeilen", () => {
    expect(tableReport(scanOf({ columns: ["A"], rows: rows(2) }), true)).toEqual({ name: "T", columns: ["A"], headerRows: 2, readRows: 2, error: null });
    expect(tableReport(scanOf({ columns: ["A"], rowCount: 5, rows: rows(2) }), true)).toEqual({
      name: "T",
      columns: ["A"],
      headerRows: 5,
      readRows: 2,
      error: "3 Zeilen fehlen beim Lesen",
    });
    expect(tableReport(scanOf({ columns: ["A"], rowCount: 1, rows: rows(3) }), true).error).toBeNull();
  });

  it("behält Spalten und Kopfzeilen bei einem Lesefehler", () => {
    expect(tableReport(scanOf({ columns: ["A"], rowCount: 4, dataError: new Error("Seite defekt") }), true)).toEqual({
      name: "T",
      columns: ["A"],
      headerRows: 4,
      readRows: 0,
      error: "Seite defekt",
    });
  });

  it("meldet eine unlesbare Definition auch ohne Tabellenprüfung", () => {
    expect(tableReport(scanOf({ tableError: "kaputt" }), false)).toEqual({ name: "T", columns: [], headerRows: 0, readRows: 0, error: "kaputt" });
  });

  it("übernimmt ohne Tabellenprüfung die Kopfzeilen ungeprüft", () => {
    const scan = scanOf({ columns: ["A"], rowCount: 9, rows: rows(1) }, { fullRead: false, readRows: false });
    expect(tableReport(scan, false)).toEqual({ name: "T", columns: ["A"], headerRows: 9, readRows: 9, error: null });
  });
});
