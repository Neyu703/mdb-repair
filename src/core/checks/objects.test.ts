import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../report";
import { catalog, fakeReader } from "../__fixtures__/fakeReader";
import type { CatalogEntry, FakeEntry } from "../__fixtures__/fakeReader";
import { objectsCheck } from "./objects";

const entry = (Name: string, Type: number, Database: string | null = null): CatalogEntry => ({ Name, Type, Database });
const run = (system: Record<string, FakeEntry>) =>
  objectsCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}, system), options: DEFAULT_OPTIONS, tables: [] }) ?? { findings: [] };

describe("objectsCheck: verlorene Objekte", () => {
  it("zählt Abfragen, Formulare, Berichte, Makros und Module und ignoriert andere Typen", () => {
    const rows = [
      entry("Abfrage1", 5),
      entry("Formular1", -32768),
      entry("Formular2", -32768),
      entry("Bericht1", -32764),
      entry("Makro1", -32766),
      entry("Modul1", -32761),
      entry("Modul2", -32761),
      entry("Modul3", -32761),
      entry("Tabelle1", 1),
    ];
    const output = run(catalog(rows, []));
    expect(output.lost).toEqual({ queries: 1, forms: 2, reports: 1, macros: 1, modules: 3, relationships: 0 });
    expect(output.findings).toMatchObject([{ check: "objects", severity: "info", title: "Nur der Hauptweg behält alles" }]);
    expect(output.findings[0].detail).toContain("2 Formulare, 1 Bericht, 1 Makro, 3 VBA-Module");
  });

  it("zählt versteckte ~sq_-Abfragen nicht mit", () => {
    const rows = [entry("Abfrage1", 5), entry("~sq_fFormular1", 5), entry("~sq_rBericht1", 5)];
    expect(run(catalog(rows)).lost?.queries).toBe(1);
  });

  it("zählt jede Beziehung einmal und ignoriert MSys-Beziehungen", () => {
    const relationships = ["fk_a", "fk_a", "fk_b", "MSysNavPaneGroupsMSysNavPaneGroupToObjects"];
    expect(run(catalog([], relationships)).lost?.relationships).toBe(2);
  });

  it("meldet nichts, wenn nur Abfragen und Beziehungen da sind", () => {
    expect(run(catalog([entry("Abfrage1", 5)], ["fk"]))).toEqual({
      lost: { queries: 1, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 1 },
      findings: [],
    });
  });
});

describe("objectsCheck: verknüpfte Tabellen und Reste", () => {
  it("warnt vor verknüpften Tabellen und nennt ihre Quelle", () => {
    const rows = [entry("Kunden", 6, "\\\\server\\daten.mdb"), entry("Orte", 6, "\\\\server\\daten.mdb"), entry("Alt", 6), entry("Sql", 4)];
    const { findings } = run(catalog(rows));
    expect(findings).toMatchObject([
      { severity: "warning", title: "Verknüpfte Tabellen" },
      { severity: "warning", title: "ODBC-verknüpfte Tabellen" },
    ]);
    expect(findings[0].detail).toContain("3 Tabellen liegen nicht in dieser Datei: „Kunden“, „Orte“ und „Alt“. Sie stammen aus „\\\\server\\daten.mdb“.");
    expect(findings[1].detail).toContain("1 Tabelle liegt auf einem Datenbankserver: „Sql“.");
  });

  it("nennt keine Quelle, wenn keine bekannt ist", () => {
    expect(run(catalog([entry("Alt", 6)])).findings[0].detail).not.toContain("stammen");
  });

  it("weist auf ~TMP-Tabellen hin", () => {
    expect(run(catalog([entry("~TMPCLP12345", 1), entry("~tmp", 5)])).findings).toMatchObject([{ severity: "info", title: "Reste abgebrochener Vorgänge" }]);
  });
});

describe("objectsCheck: unlesbares Verzeichnis", () => {
  it("warnt, wenn MSysObjects nicht lesbar ist", () => {
    for (const system of [{ MSysObjects: { tableError: new Error("defekt") } }, { MSysObjects: { dataError: "defekt" } }]) {
      const output = run(system);
      expect(output.lost).toBeNull();
      expect(output.findings).toMatchObject([{ severity: "warning", title: "Objektverzeichnis nicht lesbar" }]);
    }
  });

  it("warnt, wenn MSysRelationships nicht lesbar ist", () => {
    const system = { ...catalog([]), MSysRelationships: { dataError: new Error("defekt") } };
    expect(run(system).lost).toBeNull();
  });
});
