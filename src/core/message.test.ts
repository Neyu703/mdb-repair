import { describe, expect, it } from "vitest";
import { isMessage, message, messageList, quotedList } from "./message";

describe("message", () => {
  it("names a key, with values only when given", () => {
    expect(message("worker.unreadable")).toEqual({ key: "worker.unreadable" });
    expect(message("header.truncated.detail", { pageSize: 4096, rest: 7 })).toEqual({ key: "header.truncated.detail", values: { pageSize: 4096, rest: 7 } });
  });

  it("tells messages from lists", () => {
    expect(isMessage(message("worker.unreadable"))).toBe(true);
    expect(isMessage(quotedList(["A"]))).toBe(false);
  });
});

describe("quotedList", () => {
  it("keeps all names up to the limit", () => {
    expect(quotedList(["A", "B"])).toEqual({ items: ["A", "B"], quoted: true, more: 0 });
  });

  it("counts the names beyond the limit", () => {
    expect(quotedList(["A", "B", "C", "D"], 2)).toEqual({ items: ["A", "B"], quoted: true, more: 2 });
  });
});

describe("messageList", () => {
  it("lists messages unquoted", () => {
    const items = [message("units.forms", { count: 2 })];
    expect(messageList(items)).toEqual({ items, quoted: false, more: 0 });
  });
});
