import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../report";
import { scanOf } from "../__fixtures__/fakeReader";
import type { FakeEntry } from "../__fixtures__/fakeReader";
import { columnsCheck } from "./columns";

const run = (entry: FakeEntry) => columnsCheck.runTable?.(scanOf(entry), DEFAULT_OPTIONS) ?? [];
const rows = [{ A: 1, B: "x", C: "y" }];

describe("columnsCheck", () => {
  it("findet nichts bei lesbaren, gewöhnlichen Spalten", () => {
    expect(run({ columns: ["A", "B"], rows })).toEqual([]);
  });

  it("nennt die Spalte, an der das Lesen scheitert", () => {
    const findings = run({ columns: ["A", "B", "C"], rows, columnErrors: { B: new Error("Unknown memo type 9") } });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ check: "columns", severity: "error", title: "Spalte nicht lesbar", table: "T", column: "B" });
    expect(findings[0].detail).toContain("Memo- oder OLE-Wert");
  });

  it("ordnet den Fehler den Datenseiten zu, wenn keine Spalte lesbar ist", () => {
    const findings = run({ columns: ["A", "B"], rows, dataError: new Error("Wrong page type. Expected 1 but received 4.") });
    expect(findings).toMatchObject([{ severity: "info", title: "Alle Spalten betroffen" }]);
    expect(findings[0].detail).toContain("Seitentyp");
  });

  it("sagt, wenn keine einzelne Spalte schuld ist", () => {
    // Rare case the fake cannot produce: the full read fails, every single column reads
    const combined = { ...scanOf({ columns: ["A", "B"], rows }), rows: null, readError: "nur zusammen" };
    expect(columnsCheck.runTable?.(combined, DEFAULT_OPTIONS)).toMatchObject([{ severity: "info", title: "Keine einzelne Spalte schuld" }]);
  });

  it("prüft keine einzelnen Spalten, wenn nur Zeilen fehlen", () => {
    expect(run({ columns: ["A"], rowCount: 5, rows })).toEqual([]);
  });

  it("weist auf Anlage-, Mehrwert- und OLE-Felder hin", () => {
    const findings = run({
      columns: [{ name: "Anlagen", type: "complex" }, { name: "Bild", type: "ole" }, { name: "Foto", type: "ole" }, "Text"],
      rows: [],
    });
    expect(findings).toMatchObject([
      { severity: "info", title: "Anlage- oder mehrwertige Felder" },
      { severity: "info", title: "OLE-Objekte" },
    ]);
    expect(findings[1].detail).toContain("„Bild“ und „Foto“");
  });

  it("warnt vor unmöglichen Textlängen", () => {
    const findings = run({ columns: [{ name: "Leer", size: 0 }, { name: "Riesig", size: 4000 }, { name: "Gut", size: 510 }, { name: "Zahl", type: "long", size: 0 }] });
    expect(findings.map(({ column }) => column)).toEqual(["Leer", "Riesig"]);
    expect(findings[1]).toMatchObject({ severity: "warning", title: "Spaltendefinition unplausibel" });
  });
});
