import { readFileSync } from "node:fs";
import { Buffer } from "buffer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { countLostObjects, diagnose, findIncidentTable, openDatabase, readTable } from "./diagnosis";
import type { TableReport } from "./report";

type Reader = Parameters<typeof diagnose>[0];
type Table = ReturnType<Reader["getTable"]>;
type FakeTable = { columns?: string[]; rowCount?: number; rows?: unknown[]; dataError?: unknown };
type FakeEntry = FakeTable | { tableError: unknown };
type CatalogRow = { Name: string; Type: number };

function fakeTable({ columns = [], rowCount, rows = [], dataError }: FakeTable): Table {
  return {
    rowCount: rowCount ?? rows.length,
    getColumnNames: () => columns,
    getData: () => {
      if (dataError !== undefined) throw dataError;
      return rows;
    },
  } as unknown as Table;
}

/** User tables come from getTableNames(), system tables only when asked for them, like mdb-reader. */
function fakeReader(user: Record<string, FakeEntry>, system: Record<string, FakeEntry> = {}): Reader {
  const all: Record<string, FakeEntry> = { ...system, ...user };
  return {
    getTableNames: (options?: { systemTables?: boolean }) => Object.keys(options?.systemTables ? system : user),
    getTable: (name: string) => {
      const entry = all[name];
      if (!entry) throw new Error(`Table ${name} not found`);
      if ("tableError" in entry) throw entry.tableError;
      return fakeTable(entry);
    },
  } as Reader;
}

const catalogRow = (Name: string, Type: number): CatalogRow => ({ Name, Type });

function catalog(rows: CatalogRow[], relationships?: string[]): Record<string, FakeEntry> {
  const system: Record<string, FakeEntry> = { MSysObjects: { rows } };
  if (relationships) system.MSysRelationships = { rows: relationships.map((szRelationship) => ({ szRelationship })) };
  return system;
}

function tableReport(name: string, columns: string[]): TableReport {
  return { name, columns, headerRows: 0, readRows: 0, error: null };
}

describe("diagnose mit der echten Beispieldatenbank", () => {
  // Like the worker (browserGlobals): mdb-reader's browser build uses the global Buffer
  beforeAll(() => {
    vi.stubGlobal("Buffer", Buffer);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("liest alle Tabellen und zählt Abfragen und Beziehungen", () => {
    const bytes = readFileSync(new URL("./__fixtures__/sample.mdb", import.meta.url));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const report = diagnose(openDatabase(buffer));

    expect(report.verdict).toBe("rescuable");
    expect(report.tables).toHaveLength(3);
    const rows = Object.fromEntries(report.tables.map(({ name, headerRows, readRows, error }) => [name, { headerRows, readRows, error }]));
    expect(rows).toEqual({
      STOERUNG: { headerRows: 3, readRows: 3, error: null },
      VERSION: { headerRows: 1, readRows: 1, error: null },
      ANLAGE: { headerRows: 1, readRows: 1, error: null },
    });
    expect(report.tables.find(({ name }) => name === "STOERUNG")?.columns).toEqual(["ID", "MELDUNG", "DATUM", "ANLAGE_ID"]);
    expect(report.lost).toEqual({ queries: 2, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 1 });
    expect(report.incidentTable).toBe("with-id");
  });

  it("lässt eine Datei ohne Access-Kopf nicht öffnen", () => {
    expect(() => openDatabase(new ArrayBuffer(64))).toThrow();
  });
});

describe("readTable", () => {
  it("meldet eine vollständig lesbare Tabelle ohne Fehler", () => {
    const reader = fakeReader({ T: { columns: ["A", "B"], rows: [{}, {}] } });
    expect(readTable(reader, "T")).toEqual({ name: "T", columns: ["A", "B"], headerRows: 2, readRows: 2, error: null });
  });

  it("meldet fehlende Zeilen, wenn weniger Zeilen lesbar sind als im Kopf stehen", () => {
    const reader = fakeReader({ T: { columns: ["A"], rowCount: 5, rows: [{}, {}] } });
    expect(readTable(reader, "T")).toEqual({ name: "T", columns: ["A"], headerRows: 5, readRows: 2, error: "3 Zeilen fehlen beim Lesen" });
  });

  it("behält Spalten und Kopfzeilen, wenn das Lesen der Daten scheitert", () => {
    const reader = fakeReader({ T: { columns: ["A"], rowCount: 4, dataError: new Error("Seite defekt") } });
    expect(readTable(reader, "T")).toEqual({ name: "T", columns: ["A"], headerRows: 4, readRows: 0, error: "Seite defekt" });
  });

  it("meldet eine Tabelle, deren Definition nicht lesbar ist", () => {
    const reader = fakeReader({ T: { tableError: new Error("Definition defekt") } });
    expect(readTable(reader, "T")).toEqual({ name: "T", columns: [], headerRows: 0, readRows: 0, error: "Definition defekt" });
  });

  it("wandelt geworfene Nicht-Fehler in Text um", () => {
    const reader = fakeReader({ T: { columns: ["A"], dataError: "kaputt" } });
    expect(readTable(reader, "T").error).toBe("kaputt");
  });
});

describe("countLostObjects", () => {
  it("zählt Abfragen, Formulare, Berichte, Makros und Module und ignoriert andere Typen", () => {
    const rows = [
      catalogRow("Abfrage1", 5),
      catalogRow("Formular1", -32768),
      catalogRow("Formular2", -32768),
      catalogRow("Bericht1", -32764),
      catalogRow("Makro1", -32766),
      catalogRow("Modul1", -32761),
      catalogRow("Modul2", -32761),
      catalogRow("Modul3", -32761),
      catalogRow("Tabelle1", 1),
    ];
    expect(countLostObjects(fakeReader({}, catalog(rows, [])))).toEqual({
      queries: 1,
      forms: 2,
      reports: 1,
      macros: 1,
      modules: 3,
      relationships: 0,
    });
  });

  it("zählt versteckte ~sq_-Abfragen nicht mit", () => {
    const rows = [catalogRow("Abfrage1", 5), catalogRow("~sq_fFormular1", 5), catalogRow("~sq_rBericht1", 5)];
    expect(countLostObjects(fakeReader({}, catalog(rows)))?.queries).toBe(1);
  });

  it("zählt jede Beziehung einmal und ignoriert MSys-Beziehungen", () => {
    const relationships = ["fk_a", "fk_a", "fk_b", "MSysNavPaneGroupsMSysNavPaneGroupToObjects"];
    expect(countLostObjects(fakeReader({}, catalog([], relationships)))?.relationships).toBe(2);
  });

  it("ergibt 0 Beziehungen ohne MSysRelationships", () => {
    expect(countLostObjects(fakeReader({}, catalog([])))?.relationships).toBe(0);
  });

  it("ergibt null, wenn MSysObjects nicht lesbar ist", () => {
    expect(countLostObjects(fakeReader({}, { MSysObjects: { tableError: new Error("defekt") } }))).toBeNull();
    expect(countLostObjects(fakeReader({}, { MSysObjects: { dataError: new Error("defekt") } }))).toBeNull();
  });

  it("ergibt null, wenn MSysRelationships nicht lesbar ist", () => {
    const system = { ...catalog([]), MSysRelationships: { dataError: new Error("defekt") } };
    expect(countLostObjects(fakeReader({}, system))).toBeNull();
  });
});

describe("findIncidentTable", () => {
  it("erkennt STOERUNG mit Spalte ID unabhängig von der Großschreibung", () => {
    expect(findIncidentTable([tableReport("Andere", []), tableReport("Stoerung", ["Meldung", "Id"])])).toBe("with-id");
  });

  it("erkennt STOERUNG ohne Spalte ID", () => {
    expect(findIncidentTable([tableReport("STOERUNG", ["MELDUNG", "ANLAGE_ID"])])).toBe("without-id");
  });

  it("meldet eine fehlende Tabelle STOERUNG", () => {
    expect(findIncidentTable([tableReport("VERSION", ["ID"])])).toBe("absent");
    expect(findIncidentTable([])).toBe("absent");
  });
});

describe("diagnose", () => {
  it("meldet beschädigt, sobald eine Tabelle nicht vollständig lesbar ist", () => {
    const reader = fakeReader(
      { STOERUNG: { columns: ["MELDUNG"], rows: [{}] }, ARCHIV: { columns: ["A"], rowCount: 3, rows: [{}] } },
      { MSysObjects: { tableError: new Error("defekt") } },
    );
    expect(diagnose(reader)).toEqual({
      verdict: "damaged",
      tables: [
        { name: "STOERUNG", columns: ["MELDUNG"], headerRows: 1, readRows: 1, error: null },
        { name: "ARCHIV", columns: ["A"], headerRows: 3, readRows: 1, error: "2 Zeilen fehlen beim Lesen" },
      ],
      lost: null,
      incidentTable: "without-id",
    });
  });

  it("meldet lesbar bei einer Datei ohne eigene Tabellen", () => {
    expect(diagnose(fakeReader({}, catalog([])))).toEqual({
      verdict: "rescuable",
      tables: [],
      lost: { queries: 0, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 0 },
      incidentTable: "absent",
    });
  });

  it("lässt Fehler beim Lesen des Tabellenkatalogs zum Aufrufer durch", () => {
    const reader = {
      getTableNames: () => {
        throw new Error("Katalog defekt");
      },
      getTable: () => {
        throw new Error("nicht erreicht");
      },
    } as unknown as Reader;
    expect(() => diagnose(reader)).toThrow("Katalog defekt");
  });
});
