// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { message } from "../core/message";
import { describeFile, locationOf, tableStatus } from "./format";
import { finding, table } from "./__fixtures__/diagnosis";

describe("describeFile", () => {
  it("shows the size in MB with one decimal and the modification date", () => {
    const modified = new Date(2023, 10, 14, 9, 5).getTime();
    expect(describeFile({ name: "a.mdb", size: 14_155_776, modified }).replace(/\s/g, " ")).toBe("13.5 MB · modified Nov 14, 2023, 9:05 AM");
  });
});

describe("locationOf", () => {
  it("names table and column as far as known", () => {
    expect(locationOf({ table: "A", column: "B" })).toBe("Table A, Column B");
    expect(locationOf({ column: "B" })).toBe("Column B");
    expect(locationOf({})).toBe("");
  });
});

describe("tableStatus", () => {
  it("evaluates read errors and findings", () => {
    expect(tableStatus(table(), [])).toBe("ok");
    expect(tableStatus(table(), [finding({ severity: "info" })])).toBe("ok");
    expect(tableStatus(table(), [finding({ severity: "warning" })])).toBe("warning");
    expect(tableStatus(table(), [finding({ severity: "error" })])).toBe("error");
    expect(tableStatus(table({ error: message("readError.raw", { text: "broken" }) }), [])).toBe("error");
  });
});
