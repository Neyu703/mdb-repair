import { Buffer } from "buffer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { catalog, fakeReader, sampleBytes } from "./__fixtures__/fakeReader";
import { makeHeader } from "./__fixtures__/header";
import { diagnose, openDatabase, runChecks, toBytes, unreadableFindings } from "./diagnosis";
import type { Reader } from "./diagnosis";
import { CHECK_IDS, DEFAULT_OPTIONS } from "./report";
import type { CheckId, CheckOptions, Finding } from "./report";

const only = (ids: CheckId[], rowLimit = 0): CheckOptions => ({
  enabled: Object.fromEntries(CHECK_IDS.map((id) => [id, ids.includes(id)])) as Record<CheckId, boolean>,
  rowLimit,
});
const brief = (findings: Finding[]): string[] => findings.map(({ check, severity, title, table, column }) => [check, severity, title, table, column].filter(Boolean).join(" | "));

// Like the worker (browserGlobals): mdb-reader's browser build uses the global Buffer
beforeAll(() => {
  vi.stubGlobal("Buffer", Buffer);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("diagnose mit der echten Beispieldatenbank", () => {
  it("liest alle Tabellen, zählt Objekte und findet nur Hinweise", () => {
    const report = diagnose(sampleBytes(), DEFAULT_OPTIONS);

    expect(report.verdict).toBe("rescuable");
    expect(report.checks).toEqual([...CHECK_IDS]);
    expect(report.file).toEqual({ format: "Jet 4 (Access 2000–2003)", pageSize: 4096, size: 131072, creationDate: "2026-11-26T11:57:12.365Z", hasPassword: false });
    const rows = Object.fromEntries(report.tables.map(({ name, headerRows, readRows, error }) => [name, { headerRows, readRows, error }]));
    expect(rows).toEqual({
      STOERUNG: { headerRows: 3, readRows: 3, error: null },
      VERSION: { headerRows: 1, readRows: 1, error: null },
      ANLAGE: { headerRows: 1, readRows: 1, error: null },
    });
    expect(report.tables.find(({ name }) => name === "STOERUNG")?.columns).toEqual(["ID", "MELDUNG", "DATUM", "ANLAGE_ID"]);
    expect(report.lost).toEqual({ queries: 2, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 1 });
    expect(report.incidentTable).toBe("with-id");
    expect(brief(report.findings)).toEqual(["names | info | Spaltennamen brauchen Klammern | VERSION", "incident | info | Tabelle STOERUNG erkannt | STOERUNG"]);
  });

  it("nimmt auch einen ArrayBuffer", () => {
    const bytes = sampleBytes();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    expect(diagnose(buffer, only(["tables"])).tables).toHaveLength(3);
  });

  it("meldet eine abgeschnittene Datei als beschädigt", () => {
    const report = diagnose(sampleBytes().slice(0, 131072 - 5 * 4096 - 100), DEFAULT_OPTIONS);
    expect(report.verdict).toBe("damaged");
    expect(brief(report.findings).slice(0, 4)).toEqual([
      "header | error | Datei ist abgeschnitten",
      "tables | error | Tabelle nicht lesbar | STOERUNG",
      "tables | error | Tabelle nicht lesbar | VERSION",
      "tables | error | Tabelle nicht lesbar | ANLAGE",
    ]);
    expect(report.findings[2].detail).toContain("hinter dem Dateiende");
    expect(report.tables.map(({ readRows, error }) => [readRows, error])).toEqual([
      [0, "Trying to access beyond buffer length"],
      [0, "Page 27 does not exist"],
      [0, "Page 28 does not exist"],
    ]);
  });

  it("lässt eine Datei ohne Access-Kopf nicht öffnen", () => {
    expect(() => openDatabase(new ArrayBuffer(64))).toThrow();
    expect(() => diagnose(new Uint8Array(64), DEFAULT_OPTIONS)).toThrow();
  });
});

describe("runChecks", () => {
  const damaged = (): Reader =>
    fakeReader(
      {
        STOERUNG: { columns: ["MELDUNG"], rows: [{ MELDUNG: "a" }] },
        ARCHIV: { columns: [{ name: "ID", type: "long", autoLong: true }], rowCount: 3, rows: [{ ID: 1 }, { ID: 1 }] },
      },
      { MSysObjects: { tableError: new Error("defekt") } },
    );

  it("sammelt die Befunde aller Prüfungen, Fehler zuerst", () => {
    const report = runChecks(damaged(), sampleBytes(), DEFAULT_OPTIONS);
    expect(report.verdict).toBe("damaged");
    expect(brief(report.findings)).toEqual([
      "tables | error | Zeilen fehlen | ARCHIV",
      "keys | error | AutoWert doppelt | ARCHIV | ID",
      "objects | warning | Objektverzeichnis nicht lesbar",
      "incident | warning | STOERUNG ohne Spalte ID | STOERUNG",
    ]);
    expect(report.tables).toEqual([
      { name: "STOERUNG", columns: ["MELDUNG"], headerRows: 1, readRows: 1, error: null },
      { name: "ARCHIV", columns: ["ID"], headerRows: 3, readRows: 2, error: "1 Zeilen fehlen beim Lesen" },
    ]);
    expect(report.lost).toBeNull();
    expect(report.incidentTable).toBe("without-id");
  });

  it("führt nur eingeschaltete Prüfungen aus", () => {
    const report = runChecks(damaged(), sampleBytes(), only(["keys", "names"]));
    expect(report.checks).toEqual(["keys", "names"]);
    expect(brief(report.findings)).toEqual(["keys | error | AutoWert doppelt | ARCHIV | ID"]);
    expect(report.tables[1]).toEqual({ name: "ARCHIV", columns: ["ID"], headerRows: 3, readRows: 3, error: null });
    expect(report.lost).toBeNull();
    expect(report.incidentTable).toBe("absent");
  });

  it("liest ohne Prüfungen keine Zeilen und urteilt nicht über die Rettbarkeit", () => {
    const reader = fakeReader({ T: { columns: ["A"], rowCount: 2, dataError: new Error("nie gelesen") } }, catalog([]));
    expect(runChecks(reader, sampleBytes(), only([]))).toMatchObject({ verdict: "unchecked", findings: [], checks: [], tables: [{ name: "T", readRows: 2, error: null }] });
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
    expect(() => runChecks(reader, sampleBytes(), DEFAULT_OPTIONS)).toThrow("Katalog defekt");
  });
});

describe("toBytes", () => {
  it("lässt Uint8Array unverändert und umhüllt ArrayBuffer", () => {
    const bytes = new Uint8Array(3);
    expect(toBytes(bytes)).toBe(bytes);
    expect(toBytes(new ArrayBuffer(2))).toEqual(new Uint8Array(2));
  });
});

describe("unreadableFindings", () => {
  it("nennt nur den Kopffehler, wenn der schon alles erklärt", () => {
    expect(brief(unreadableFindings(new TextEncoder().encode("keine Datenbank"), new Error("Wrong page type")))).toEqual(["header | error | Keine Access-Datei"]);
  });

  it("erklärt, warum eine stark abgeschnittene Datei nicht lesbar ist", () => {
    const truncated = sampleBytes().slice(0, 4096 * 8 + 10);
    expect(() => diagnose(truncated, DEFAULT_OPTIONS)).toThrow("Page 17 does not exist");
    expect(brief(unreadableFindings(truncated, new Error("Page 17 does not exist")))).toEqual(["header | error | Datei ist abgeschnitten"]);
  });

  it("ergänzt den Grund des Lesers bei unauffälligem Kopf", () => {
    const findings = unreadableFindings(makeHeader({ signature: "Standard ACE DB", version: 3, encodingKey: [1, 2, 3, 4] }), new Error("Wrong password"));
    expect(brief(findings)).toEqual(["header | error | Datenbank lässt sich nicht öffnen", "header | warning | Datenbank ist verschlüsselt"]);
    expect(findings[0].detail).toContain("Kennwort verschlüsselt");
  });
});
