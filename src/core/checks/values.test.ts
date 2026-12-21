import { describe, expect, it } from "vitest";
import { message } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import { scanOf, values } from "../__fixtures__/fakeReader";
import type { FakeEntry } from "../__fixtures__/fakeReader";
import { isGarbledText, isImpossibleDate, valuesCheck } from "./values";

const run = (entry: FakeEntry) => valuesCheck.runTable?.(scanOf(entry), DEFAULT_OPTIONS) ?? [];

describe("isImpossibleDate", () => {
  it("recognises invalid dates and years outside 100 to 9999", () => {
    expect(isImpossibleDate(new Date(Number.NaN))).toBe(true);
    expect(isImpossibleDate(new Date("0050-01-01T00:00:00Z"))).toBe(true);
    expect(isImpossibleDate(new Date(Date.UTC(10000, 0, 1)))).toBe(true);
  });

  it("lets valid dates and other values through", () => {
    expect(isImpossibleDate(new Date("1899-12-30T00:00:00Z"))).toBe(false);
    expect(isImpossibleDate(new Date("0100-01-01T00:00:00Z"))).toBe(false);
    expect(isImpossibleDate(null)).toBe(false);
    expect(isImpossibleDate("2026-01-01")).toBe(false);
  });
});

describe("isGarbledText", () => {
  it("recognises control and replacement characters", () => {
    expect(isGarbledText("Pump\u0000stops")).toBe(true);
    expect(isGarbledText("Pr\uFFFDss")).toBe(true);
    expect(isGarbledText("a\u001Fb")).toBe(true);
  });

  it("lets tabs, line breaks, umlauts and non-text through", () => {
    expect(isGarbledText("Line 1\r\nLine 2\tÄÖÜß")).toBe(false);
    expect(isGarbledText(null)).toBe(false);
    expect(isGarbledText(5)).toBe(false);
  });
});

describe("valuesCheck", () => {
  it("finds nothing in clean values", () => {
    expect(run({ columns: [{ name: "V", type: "datetime" }], rows: values(new Date("2026-01-01"), null) })).toEqual([]);
  });

  it("counts impossible dates and names the first row", () => {
    const rows = values(new Date("2026-01-01"), new Date(Number.NaN), new Date("0001-01-01T00:00:00Z"));
    const [finding] = run({ columns: [{ name: "V", type: "datetime" }], rows });
    expect(finding).toMatchObject({ check: "values", severity: "warning", title: message("values.impossibleDate.title"), table: "T", column: "V" });
    expect(finding.detail).toEqual(message("values.impossibleDate.detail", { affected: message("values.affected", { count: 2 }), row: 2 }));
  });

  it("reports garbled text in text and memo columns", () => {
    expect(run({ columns: [{ name: "V", type: "text" }], rows: values("ok", "x\u0001") })).toMatchObject([{ title: message("values.garbled.title") }]);
    const [finding] = run({ columns: [{ name: "V", type: "memo" }], rows: values("\uFFFD") });
    expect(finding.detail).toEqual(message("values.garbled.detail", { affected: message("values.affected", { count: 1 }), row: 1 }));
  });

  it("skips other types and unreadable columns", () => {
    expect(run({ columns: [{ name: "V", type: "long" }], rows: values(1) })).toEqual([]);
    expect(run({ columns: [{ name: "V", type: "text" }], rows: values("\u0000"), columnErrors: { V: new Error("gone") } })).toEqual([]);
  });

  it("respects rowLimit", () => {
    const scan = scanOf({ columns: [{ name: "V", type: "text" }], rows: values("ok", "\u0000") }, { rowLimit: 1 });
    expect(valuesCheck.runTable?.(scan, DEFAULT_OPTIONS)).toEqual([]);
  });
});
