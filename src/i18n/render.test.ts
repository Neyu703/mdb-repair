// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { message, quotedList } from "../core/message";
import { i18nController } from "./index";
import { renderList, renderMessage } from "./render";

afterEach(async () => {
  await i18nController.setLanguage("en");
});

describe("renderList", () => {
  it("quotes and joins items with a conjunction", () => {
    expect(renderList({ items: ["A", "B"], quoted: true, more: 0 })).toBe("“A” and “B”");
  });

  it("appends the overflow count", () => {
    expect(renderList({ items: ["A", "B"], quoted: true, more: 3 })).toContain("3 more");
  });

  it("joins plain items without quotes", () => {
    expect(renderList({ items: ["x", "y"], quoted: false, more: 0 })).toBe("x, y");
  });

  it("renders nested messages inside lists", () => {
    const text = renderList({ items: [message("units.rows", { count: 1 }), message("units.rows", { count: 2 })], quoted: false, more: 0 });
    expect(text).toBe("1 row, 2 rows");
  });
});

describe("renderMessage", () => {
  it("handles plurals and nested values", () => {
    expect(renderMessage(message("tables.heading", { count: 1 }))).toBe("1 table");
    expect(renderMessage(message("tables.heading", { count: 2 }))).toBe("2 tables");
  });

  it("renders list and message values passed as parameters", () => {
    const text = renderMessage(message("table.columnList", { count: 2, names: quotedList(["A", "B"]) }));
    expect(text).toBe("2 columns: “A” and “B”");
    expect(renderMessage(message("table.columnList", { count: 1, names: message("units.rows", { count: 1 }) }))).toBe("1 column: 1 row");
  });

  it("renders in the selected language", async () => {
    await i18nController.setLanguage("de");
    expect(renderMessage(message("tables.heading", { count: 2 }))).toBe(i18nController.i18n.t("tables.heading", { count: 2 }));
    expect(renderMessage(message("tables.heading", { count: 2 }))).not.toBe("2 tables");
  });
});
