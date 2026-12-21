import { describe, expect, it } from "vitest";
import { message } from "./message";
import { describeError, explainError } from "./readErrors";

describe("explainError", () => {
  it.each([
    ["Data page 12 does not belong to table STOERUNG", "readError.foreignPage", true],
    ["Wrong page type. Expected 1 but received 0.", "readError.pageType", true],
    ["Page 900 does not exist", "readError.pageMissing", true],
    ['The value of "offset" is out of range.', "readError.outOfRange", true],
    ["Attempt to access memory outside buffer bounds", "readError.outOfRange", true],
    ["Trying to access beyond buffer length", "readError.outOfRange", true],
    ["Unknown memo type 3", "readError.memoOle", true],
    ["Unknown OLE type 7", "readError.memoOle", true],
    ["Cannot read rows > 1000", "readError.tooManyRows", true],
    ["Could not find table definition page", "readError.definitionPage", true],
    ["Unsupported column type", "readError.columnType", false],
    ["Complex columns are not supported", "readError.columnType", false],
    ["Wrong password", "readError.password", false],
    ["Unsupported version '9'", "readError.version", false],
    ["Not implemented yet", "readError.encryption", false],
    ["Unsupported encryption provider: 9.9", "readError.encryption", false],
  ])('explains "%s"', (raw, key, damage) => {
    const explained = explainError(raw);
    expect(explained.key).toBe(key);
    expect(explained.damage).toBe(damage);
  });

  it("treats unknown messages as damage", () => {
    expect(explainError("whatever")).toEqual({ key: "readError.unknown", damage: true });
  });
});

describe("describeError", () => {
  it("attaches the original message", () => {
    expect(describeError("Page 3 does not exist")).toEqual(message("readError.described", { text: message("readError.pageMissing"), raw: "Page 3 does not exist" }));
  });
});
