import { describe, expect, it } from "vitest";
import { message, quotedList } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import { scanOf } from "../__fixtures__/fakeReader";
import type { FakeEntry } from "../__fixtures__/fakeReader";
import { columnsCheck } from "./columns";

const run = (entry: FakeEntry) => columnsCheck.runTable?.(scanOf(entry), DEFAULT_OPTIONS) ?? [];
const rows = [{ A: 1, B: "x", C: "y" }];

describe("columnsCheck", () => {
  it("finds nothing in readable, ordinary columns", () => {
    expect(run({ columns: ["A", "B"], rows })).toEqual([]);
  });

  it("names the column that fails to read", () => {
    const findings = run({ columns: ["A", "B", "C"], rows, columnErrors: { B: new Error("Unknown memo type 9") } });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ check: "columns", severity: "error", title: message("columns.unreadable.title"), table: "T", column: "B" });
    expect(findings[0].detail.values?.described).toEqual(message("readError.described", { text: message("readError.memoOle"), raw: "Unknown memo type 9" }));
  });

  it("blames the data pages when no column is readable", () => {
    const findings = run({ columns: ["A", "B"], rows, dataError: new Error("Wrong page type. Expected 1 but received 4.") });
    expect(findings).toMatchObject([{ severity: "info", title: message("columns.allAffected.title") }]);
    expect(findings[0].detail.values?.described).toMatchObject({ values: { text: message("readError.pageType") } });
  });

  it("says when no single column is to blame", () => {
    // Rare case the fake cannot produce: the full read fails, every single column reads
    const combined = { ...scanOf({ columns: ["A", "B"], rows }), rows: null, readError: "only together" };
    expect(columnsCheck.runTable?.(combined, DEFAULT_OPTIONS)).toMatchObject([{ severity: "info", title: message("columns.noSingle.title") }]);
  });

  it("checks no single columns when only rows are missing", () => {
    expect(run({ columns: ["A"], rowCount: 5, rows })).toEqual([]);
  });

  it("points out attachment, multi-value and OLE fields", () => {
    const findings = run({
      columns: [{ name: "Attachments", type: "complex" }, { name: "Picture", type: "ole" }, { name: "Photo", type: "ole" }, "Text"],
      rows: [],
    });
    expect(findings).toMatchObject([
      { severity: "info", title: message("columns.complex.title") },
      { severity: "info", title: message("columns.ole.title") },
    ]);
    expect(findings[1].detail).toEqual(message("columns.ole.detail", { columns: quotedList(["Picture", "Photo"]) }));
  });

  it("warns about impossible text lengths", () => {
    const findings = run({ columns: [{ name: "Empty", size: 0 }, { name: "Huge", size: 4000 }, { name: "Fine", size: 510 }, { name: "Number", type: "long", size: 0 }] });
    expect(findings.map(({ column }) => column)).toEqual(["Empty", "Huge"]);
    expect(findings[1]).toMatchObject({ severity: "warning", title: message("columns.implausible.title") });
  });
});
