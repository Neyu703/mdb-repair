import { describe, expect, it } from "vitest";
import { diagnosis, fileInfo, finding, nothingLost, options, table } from "./__fixtures__/diagnosis";
import { exportName, reportJson, reportText } from "./exportReport";

const MODIFIED = new Date(2023, 10, 14, 9, 5).getTime();

describe("reportText", () => {
  it("schreibt Datei, Ergebnis, Befunde und Tabellen als deutschen Text", () => {
    const report = diagnosis({
      verdict: "damaged",
      lost: { ...nothingLost, queries: 2, forms: 1 },
      checks: ["header", "tables", "objects"],
      tables: [table(), table({ name: "ARCHIV", columns: ["TEXT"], headerRows: 10, readRows: 4, error: "6 Zeilen fehlen" })],
      findings: [
        finding({ severity: "warning", title: "Doppelte ID", table: "STOERUNG", column: "ID", detail: "ID 7 kommt zweimal vor." }),
        finding({ check: "header", severity: "error", title: "Datei ist abgeschnitten", detail: "Es fehlen 2 Seiten." }),
      ],
    });
    expect(reportText({ file: fileInfo({ modified: MODIFIED }), options: options({ rowLimit: 10_000 }), report })).toBe(
      [
        "Prüfbericht für Kunden.mdb",
        "Datei: 13,5 MB · geändert 14.11.2023, 09:05",
        "Format: Jet 4 (Access 2000–2003)",
        "Größe: 13,5 MB (14.155.776 Byte)",
        "Seitengröße: 4.096 Byte",
        "Erstellt: unbekannt",
        "Kennwort: keins",
        "Zeilen je Tabelle: höchstens 10.000",
        "",
        "Ergebnis: Beschädigt",
        "Die Prüfung fand Fehler. Das Reparaturskript versucht es trotzdem, kann bei den betroffenen Tabellen aber abbrechen. Vorher eine Sicherungskopie suchen.",
        "Objekte: 2 Abfragen, 1 Formular",
        "Nicht geprüft: Spalten, Schlüssel, Werte, Namen, Störungsprogramm",
        "",
        "Befunde (2):",
        "- [Fehler] Datei ist abgeschnitten",
        "  Es fehlen 2 Seiten.",
        "- [Warnung] Doppelte ID (Tabelle STOERUNG, Spalte ID)",
        "  ID 7 kommt zweimal vor.",
        "",
        "Tabellen (2):",
        "- STOERUNG: 3 Zeilen, Warnung",
        "  2 Spalten: ID, MELDUNG",
        "- ARCHIV: 4 von 10 Zeilen, Fehler",
        "  1 Spalte: TEXT",
        "  Lesefehler: 6 Zeilen fehlen",
        "",
      ].join("\n"),
    );
  });

  it("schreibt eine leere, vollständig geprüfte Datei knapp", () => {
    const text = reportText({ file: fileInfo(), options: options(), report: diagnosis({ tables: [] }) });
    expect(text).toContain("Zeilen je Tabelle: alle\n");
    expect(text).toContain("Ergebnis: Rettbar\n");
    expect(text).toContain("Objekte: keine Abfragen, Formulare, Berichte, Makros, VBA-Module oder Beziehungen\n");
    expect(text).not.toContain("Nicht geprüft");
    expect(text).toContain("Befunde (0):\n- keine\n");
    expect(text).toContain("Tabellen (0):\n- keine\n");
  });

  it("nennt ein nicht lesbares Objektverzeichnis und lässt ungeprüfte Objekte weg", () => {
    expect(reportText({ file: fileInfo(), options: options(), report: diagnosis({ lost: null }) })).toContain("Objekte: Objektverzeichnis nicht lesbar\n");
    expect(reportText({ file: fileInfo(), options: options(), report: diagnosis({ checks: ["tables"] }) })).not.toContain("Objekte:");
  });
});

describe("reportJson", () => {
  it("enthält Datei, Optionen und Diagnose", () => {
    const input = { file: fileInfo(), options: options(), report: diagnosis() };
    expect(JSON.parse(reportJson(input))).toEqual(input);
    expect(reportJson(input).endsWith("}\n")).toBe(true);
  });
});

describe("exportName", () => {
  it("ersetzt die Endung", () => {
    expect(exportName("Kunden.mdb", "txt")).toBe("Kunden_pruefbericht.txt");
    expect(exportName("alt.v2.accdb", "json")).toBe("alt.v2_pruefbericht.json");
    expect(exportName("ohne", "txt")).toBe("ohne_pruefbericht.txt");
  });
});
