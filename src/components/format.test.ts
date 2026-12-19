import { describe, expect, it } from "vitest";
import { describeFile, locationOf, tableStatus } from "./format";
import { finding, table } from "./__fixtures__/diagnosis";

describe("describeFile", () => {
  it("zeigt Größe in MB mit einer Nachkommastelle und das Änderungsdatum", () => {
    const modified = new Date(2023, 10, 14, 9, 5).getTime();
    expect(describeFile({ name: "a.mdb", size: 14_155_776, modified })).toBe("13,5 MB · geändert 14.11.2023, 09:05");
  });
});

describe("locationOf", () => {
  it("nennt Tabelle und Spalte, soweit bekannt", () => {
    expect(locationOf({ table: "A", column: "B" })).toBe("Tabelle A, Spalte B");
    expect(locationOf({ column: "B" })).toBe("Spalte B");
    expect(locationOf({})).toBe("");
  });
});

describe("tableStatus", () => {
  it("wertet Lesefehler und Befunde aus", () => {
    expect(tableStatus(table(), [])).toBe("ok");
    expect(tableStatus(table(), [finding({ severity: "info" })])).toBe("ok");
    expect(tableStatus(table(), [finding({ severity: "warning" })])).toBe("warning");
    expect(tableStatus(table(), [finding({ severity: "error" })])).toBe("error");
    expect(tableStatus(table({ error: "kaputt" }), [])).toBe("error");
  });
});
