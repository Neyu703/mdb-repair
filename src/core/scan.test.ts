import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "./report";
import type { CheckId, CheckOptions } from "./report";
import { fakeReader } from "./__fixtures__/fakeReader";
import { scanPlan, scanTable } from "./scan";
import type { ScanPlan } from "./scan";

const only = (ids: CheckId[], rowLimit = 0): CheckOptions => ({
  enabled: Object.fromEntries(Object.keys(DEFAULT_OPTIONS.enabled).map((id) => [id, ids.includes(id as CheckId)])) as Record<CheckId, boolean>,
  rowLimit,
});

const full: ScanPlan = { readRows: true, fullRead: true, rowLimit: 0 };
const rows = [{ A: 1, B: "x" }, { A: 2, B: "y" }, { A: 3, B: "z" }];

describe("scanPlan", () => {
  it("liest alle Zeilen nur mit der Tabellenprüfung", () => {
    expect(scanPlan(only(["tables"], 1000))).toEqual({ readRows: true, fullRead: true, rowLimit: 1000 });
    expect(scanPlan(only(["values"], 1000))).toEqual({ readRows: true, fullRead: false, rowLimit: 1000 });
  });

  it("liest keine Zeilen, wenn keine Tabellenprüfung läuft", () => {
    expect(scanPlan(only(["header", "objects", "names", "incident"]))).toMatchObject({ readRows: false });
    expect(scanPlan(only(["columns"])).readRows).toBe(true);
    expect(scanPlan(only(["keys"])).readRows).toBe(true);
  });
});

describe("scanTable", () => {
  it("liest Spalten, Kopfzeilen und alle Zeilen", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A", "B"], rowCount: 3, rows } }), "T", full);
    expect(scan).toMatchObject({ name: "T", headerRows: 3, definitionError: null, readError: null, rows });
    expect(scan.columns.map(({ name }) => name)).toEqual(["A", "B"]);
    expect(scan.values("A")).toEqual([1, 2, 3]);
    expect(scan.columnError("A")).toBeNull();
  });

  it("begrenzt die Werte für die Wertprüfungen auf rowLimit, auch nach vollem Lesen", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A"], rows } }), "T", { ...full, rowLimit: 2 });
    expect(scan.rows).toHaveLength(3);
    expect(scan.values("A")).toEqual([1, 2]);
  });

  it("liest ohne Tabellenprüfung nur rowLimit Zeilen", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A"], rows } }), "T", { readRows: true, fullRead: false, rowLimit: 1 });
    expect(scan.rows).toEqual([{ A: 1 }]);
  });

  it("liest ohne Bedarf keine Zeilen", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A"], rows, dataError: new Error("nie gelesen") } }), "T", { readRows: false, fullRead: false, rowLimit: 0 });
    expect(scan).toMatchObject({ rows: null, readError: null });
  });

  it("meldet eine unlesbare Definition", () => {
    const scan = scanTable(fakeReader({ T: { tableError: new Error("Definition defekt") } }), "T", full);
    expect(scan).toMatchObject({ columns: [], headerRows: 0, definitionError: "Definition defekt", rows: null, readError: null });
    expect(scan.values("A")).toBeNull();
    expect(scan.columnError("A")).toBeNull();
  });

  it("liest nach einem Lesefehler Spalte für Spalte und merkt sich das Ergebnis", () => {
    const reader = fakeReader({ T: { columns: ["A", "B"], rows, columnErrors: { B: "Memo kaputt" } } });
    const scan = scanTable(reader, "T", { ...full, rowLimit: 2 });
    expect(scan).toMatchObject({ rows: null, readError: "Memo kaputt" });
    expect(scan.values("A")).toEqual([1, 2]);
    expect(scan.columnError("A")).toBeNull();
    expect(scan.values("B")).toBeNull();
    expect(scan.columnError("B")).toBe("Memo kaputt");
    expect(scan.values("B")).toBeNull();
  });

  it("liest Spalten einzeln ohne Begrenzung, wenn rowLimit 0 ist", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A", "B"], rows, columnErrors: { B: new Error("x") } } }), "T", full);
    expect(scan.values("A")).toEqual([1, 2, 3]);
  });

  it("liest bei der Spaltensuche so viele Zeilen wie der gescheiterte Lesevorgang", () => {
    const entry = { columns: ["A", "B"], rows, lateColumnErrors: { B: { row: 2, error: new Error("Seite defekt") } } };
    const scan = scanTable(fakeReader({ T: entry }), "T", { ...full, rowLimit: 1 });
    expect(scan.readError).toBe("Seite defekt");
    expect(scan.columnError("B")).toBe("Seite defekt");
    expect(scan.columnError("A")).toBeNull();
    expect(scan.values("A")).toEqual([1]);
  });
});
