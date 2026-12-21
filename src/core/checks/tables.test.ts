import { describe, expect, it } from "vitest";
import { message } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import { scanOf } from "../__fixtures__/fakeReader";
import { tableReport, tablesCheck } from "./tables";
import type { TableScan } from "./types";

const run = (scan: TableScan) => tablesCheck.runTable?.(scan, DEFAULT_OPTIONS) ?? [];
const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ A: index }));

describe("tablesCheck", () => {
  it("finds nothing in a fully readable table", () => {
    expect(run(scanOf({ columns: ["A"], rows: rows(2) }))).toEqual([]);
  });

  it("reports missing rows as an error", () => {
    const [finding] = run(scanOf({ columns: ["A"], rowCount: 5, rows: rows(2) }));
    expect(finding).toMatchObject({ check: "tables", severity: "error", title: message("tables.rowsMissing.title"), table: "T" });
    expect(finding.detail).toEqual(
      message("tables.rowsMissing.detail", { headerRows: message("units.rows", { count: 5 }), readRows: 2, stuck: message("tables.rowsOnBadPages", { count: 3 }) }),
    );
    expect(run(scanOf({ columns: ["A"], rowCount: 2, rows: rows(1) }))[0].detail.values?.stuck).toEqual(message("tables.rowsOnBadPages", { count: 1 }));
  });

  it("warns about more readable rows than the header states", () => {
    expect(run(scanOf({ columns: ["A"], rowCount: 1, rows: rows(3) }))).toMatchObject([{ severity: "warning", title: message("tables.countOutdated.title") }]);
  });

  it("reports unreadable definitions and data with an explanation", () => {
    expect(run(scanOf({ tableError: new Error("Could not find table definition page") }))).toMatchObject([
      { severity: "error", title: message("tables.definitionUnreadable.title") },
    ]);
    const [finding] = run(scanOf({ columns: ["A"], dataError: new Error("Data page 7 does not belong to table T") }));
    expect(finding).toMatchObject({ severity: "error", title: message("tables.unreadable.title") });
    expect(finding.detail.values).toEqual({
      text: message("readError.foreignPage"),
      consequence: message("tables.consequence"),
      raw: "Data page 7 does not belong to table T",
    });
  });

  it("reports unsupported column types as a warning only", () => {
    const [finding] = run(scanOf({ tableError: new Error("Unsupported column type") }));
    expect(finding.severity).toBe("warning");
    expect(finding.detail.values?.consequence).toBe("");
  });
});

describe("tableReport", () => {
  it("takes over the rows read and the missing rows", () => {
    expect(tableReport(scanOf({ columns: ["A"], rows: rows(2) }), true)).toEqual({ name: "T", columns: ["A"], headerRows: 2, readRows: 2, error: null });
    expect(tableReport(scanOf({ columns: ["A"], rowCount: 5, rows: rows(2) }), true)).toEqual({
      name: "T",
      columns: ["A"],
      headerRows: 5,
      readRows: 2,
      error: message("tables.missingWhileReading", { count: 3 }),
    });
    expect(tableReport(scanOf({ columns: ["A"], rowCount: 1, rows: rows(3) }), true).error).toBeNull();
  });

  it("keeps columns and header rows on a read error", () => {
    expect(tableReport(scanOf({ columns: ["A"], rowCount: 4, dataError: new Error("Page broken") }), true)).toEqual({
      name: "T",
      columns: ["A"],
      headerRows: 4,
      readRows: 0,
      error: message("readError.raw", { text: "Page broken" }),
    });
  });

  it("reports an unreadable definition even without the table check", () => {
    expect(tableReport(scanOf({ tableError: "broken" }), false)).toEqual({ name: "T", columns: [], headerRows: 0, readRows: 0, error: message("readError.raw", { text: "broken" }) });
  });

  it("takes the header rows unchecked without the table check", () => {
    const scan = scanOf({ columns: ["A"], rowCount: 9, rows: rows(1) }, { fullRead: false, readRows: false });
    expect(tableReport(scan, false)).toEqual({ name: "T", columns: ["A"], headerRows: 9, readRows: 9, error: null });
  });
});
