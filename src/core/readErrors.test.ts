import { describe, expect, it } from "vitest";
import { describeError, explainError } from "./readErrors";

describe("explainError", () => {
  it.each([
    ["Data page 12 does not belong to table STOERUNG", "anderen Tabelle", true],
    ["Wrong page type. Expected 1 but received 0.", "Seitentyp", true],
    ["Page 900 does not exist", "Dateiende", true],
    ['The value of "offset" is out of range.', "außerhalb", true],
    ["Attempt to access memory outside buffer bounds", "außerhalb", true],
    ["Trying to access beyond buffer length", "außerhalb", true],
    ["Unknown memo type 3", "Memo- oder OLE-Wert", true],
    ["Unknown OLE type 7", "Memo- oder OLE-Wert", true],
    ["Cannot read rows > 1000", "mehr Zeilen", true],
    ["Could not find table definition page", "Definition", true],
    ["Unsupported column type", "Spaltentyp", false],
    ["Complex columns are not supported", "Spaltentyp", false],
    ["Wrong password", "Kennwort", false],
    ["Unsupported version '9'", "Dateiversion", false],
    ["Not implemented yet", "Verschlüsselungsart", false],
    ["Unsupported encryption provider: 9.9", "Verschlüsselungsart", false],
  ])("erklärt „%s“", (message, text, damage) => {
    const explained = explainError(message);
    expect(explained.text).toContain(text);
    expect(explained.damage).toBe(damage);
  });

  it("wertet unbekannte Meldungen als Schaden", () => {
    expect(explainError("irgendwas")).toEqual({ text: "Unbekannter Lesefehler.", damage: true });
  });
});

describe("describeError", () => {
  it("hängt die Originalmeldung an", () => {
    expect(describeError("Page 3 does not exist")).toMatch(/abgeschnitten\. \(Meldung: Page 3 does not exist\)$/);
  });
});
