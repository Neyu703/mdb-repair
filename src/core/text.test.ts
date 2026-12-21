import { describe, expect, it } from "vitest";
import { errorText, formatNumber, plural, quoteList } from "./text";

describe("errorText", () => {
  it("nimmt die Meldung eines Fehlers und wandelt anderes in Text um", () => {
    expect(errorText(new Error("kaputt"))).toBe("kaputt");
    expect(errorText(42)).toBe("42");
  });
});

describe("formatNumber und plural", () => {
  it("formatiert deutsch und wählt Einzahl oder Mehrzahl", () => {
    expect(formatNumber(26884)).toBe("26.884");
    expect(plural(1, "Zeile", "Zeilen")).toBe("1 Zeile");
    expect(plural(0, "Zeile", "Zeilen")).toBe("0 Zeilen");
  });
});

describe("quoteList", () => {
  it("setzt Anführungszeichen und verbindet mit „und“", () => {
    expect(quoteList([])).toBe("");
    expect(quoteList(["A"])).toBe("„A“");
    expect(quoteList(["A", "B", "C"])).toBe("„A“, „B“ und „C“");
  });

  it("kürzt lange Listen", () => {
    expect(quoteList(["A", "B", "C", "D"], 2)).toBe("„A“, „B“ und 2 weitere");
  });
});
