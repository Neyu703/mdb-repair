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
  it("reads all rows only with the table check", () => {
    expect(scanPlan(only(["tables"], 1000))).toEqual({ readRows: true, fullRead: true, rowLimit: 1000 });
    expect(scanPlan(only(["values"], 1000))).toEqual({ readRows: true, fullRead: false, rowLimit: 1000 });
  });

  it("reads no rows when no row check runs", () => {
    expect(scanPlan(only(["header", "objects", "names", "incident"]))).toMatchObject({ readRows: false });
    expect(scanPlan(only(["columns"])).readRows).toBe(true);
    expect(scanPlan(only(["keys"])).readRows).toBe(true);
  });
});

describe("scanTable", () => {
  it("reads columns, header rows and all rows", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A", "B"], rowCount: 3, rows } }), "T", full);
    expect(scan).toMatchObject({ name: "T", headerRows: 3, definitionError: null, readError: null, rows });
    expect(scan.columns.map(({ name }) => name)).toEqual(["A", "B"]);
    expect(scan.values("A")).toEqual([1, 2, 3]);
    expect(scan.columnError("A")).toBeNull();
  });

  it("limits the values for the value checks to rowLimit, even after a full read", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A"], rows } }), "T", { ...full, rowLimit: 2 });
    expect(scan.rows).toHaveLength(3);
    expect(scan.values("A")).toEqual([1, 2]);
  });

  it("reads only rowLimit rows without the table check", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A"], rows } }), "T", { readRows: true, fullRead: false, rowLimit: 1 });
    expect(scan.rows).toEqual([{ A: 1 }]);
  });

  it("reads no rows without need", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A"], rows, dataError: new Error("never read") } }), "T", { readRows: false, fullRead: false, rowLimit: 0 });
    expect(scan).toMatchObject({ rows: null, readError: null });
  });

  it("reports an unreadable definition", () => {
    const scan = scanTable(fakeReader({ T: { tableError: new Error("Definition broken") } }), "T", full);
    expect(scan).toMatchObject({ columns: [], headerRows: 0, definitionError: "Definition broken", rows: null, readError: null });
    expect(scan.values("A")).toBeNull();
    expect(scan.columnError("A")).toBeNull();
  });

  it("reads column by column after a read error and remembers the result", () => {
    const reader = fakeReader({ T: { columns: ["A", "B"], rows, columnErrors: { B: "Memo broken" } } });
    const scan = scanTable(reader, "T", { ...full, rowLimit: 2 });
    expect(scan).toMatchObject({ rows: null, readError: "Memo broken" });
    expect(scan.values("A")).toEqual([1, 2]);
    expect(scan.columnError("A")).toBeNull();
    expect(scan.values("B")).toBeNull();
    expect(scan.columnError("B")).toBe("Memo broken");
    expect(scan.values("B")).toBeNull();
  });

  it("reads columns one by one without limit when rowLimit is 0", () => {
    const scan = scanTable(fakeReader({ T: { columns: ["A", "B"], rows, columnErrors: { B: new Error("x") } } }), "T", full);
    expect(scan.values("A")).toEqual([1, 2, 3]);
  });

  it("reads as many rows in the column search as the failed read", () => {
    const entry = { columns: ["A", "B"], rows, lateColumnErrors: { B: { row: 2, error: new Error("Page broken") } } };
    const scan = scanTable(fakeReader({ T: entry }), "T", { ...full, rowLimit: 1 });
    expect(scan.readError).toBe("Page broken");
    expect(scan.columnError("B")).toBe("Page broken");
    expect(scan.columnError("A")).toBeNull();
    expect(scan.values("A")).toEqual([1]);
  });
});
