import { describe, expect, it } from "vitest";
import { message, quotedList } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import type { TableReport } from "../report";
import { fakeReader } from "../__fixtures__/fakeReader";
import { isForbidden, namesCheck, needsBrackets } from "./names";

const table = (name: string, columns: string[] = []): TableReport => ({ name, columns, headerRows: 0, readRows: 0, error: null });
const run = (tables: TableReport[]) => namesCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}), options: DEFAULT_OPTIONS, tables }).findings ?? [];

describe("isForbidden", () => {
  it.each(["a.b", "Wow!", "[x]", "back`tick", " leading", "trailing ", "tab\there", "x".repeat(65)])('rejects "%s"', (name) => {
    expect(isForbidden(name)).toBe(true);
  });

  it("allows ordinary names", () => {
    expect(isForbidden("Customer No")).toBe(false);
    expect(isForbidden("x".repeat(64))).toBe(false);
  });
});

describe("needsBrackets", () => {
  it("requires brackets for special characters, a leading digit and reserved words", () => {
    expect(needsBrackets("Customer No")).toBe(true);
    expect(needsBrackets("Price-€")).toBe(true);
    expect(needsBrackets("1Column")).toBe(true);
    expect(needsBrackets("Name")).toBe(true);
  });

  it("allows letters, digits, underscores and umlauts", () => {
    expect(needsBrackets("Straße_2")).toBe(false);
    expect(needsBrackets("_internal")).toBe(false);
  });
});

describe("namesCheck", () => {
  it("finds nothing in clean names", () => {
    expect(run([table("Customers", ["ID", "Street"])])).toEqual([]);
  });

  it("reports invalid table names and ones that need brackets", () => {
    expect(run([table("a.b"), table("Old data")])).toMatchObject([
      { check: "names", severity: "warning", title: message("names.forbidden.tables.title") },
      { severity: "info", title: message("names.brackets.tables.title") },
    ]);
  });

  it("reports column names per table", () => {
    const findings = run([table("T", ["ok", "x!", "Date New", "Date"])]);
    expect(findings).toMatchObject([
      { severity: "warning", title: message("names.forbidden.columns.title"), table: "T" },
      { severity: "info", title: message("names.brackets.columns.title"), table: "T" },
    ]);
    expect(findings[0].detail).toEqual(message("names.forbidden.columns.detail", { names: quotedList(["x!"]) }));
    expect(findings[1].detail).toEqual(message("names.brackets.columns.detail", { names: quotedList(["Date New", "Date"]) }));
  });

  it("reports duplicate table and column names regardless of case", () => {
    const findings = run([table("Customers", ["No", "NO", "no"]), table("CUSTOMERS")]);
    expect(findings).toMatchObject([
      { severity: "error", title: message("names.duplicateTable.title") },
      { severity: "error", title: message("names.duplicateColumn.title"), table: "Customers" },
    ]);
    expect(findings[0].detail).toEqual(message("names.duplicateTable.detail", { names: quotedList(["CUSTOMERS"]) }));
    expect(findings[1].detail).toEqual(message("names.duplicateColumn.detail", { names: quotedList(["NO", "no"]) }));
  });
});
