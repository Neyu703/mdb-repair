import { Buffer } from "buffer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { catalog, fakeReader, sampleBytes } from "./__fixtures__/fakeReader";
import { makeHeader } from "./__fixtures__/header";
import { diagnose, openDatabase, runChecks, toBytes, unreadableFindings } from "./diagnosis";
import type { Reader } from "./diagnosis";
import { message } from "./message";
import { CHECK_IDS, DEFAULT_OPTIONS } from "./report";
import type { CheckId, CheckOptions, Finding } from "./report";

const only = (ids: CheckId[], rowLimit = 0): CheckOptions => ({
  enabled: Object.fromEntries(CHECK_IDS.map((id) => [id, ids.includes(id)])) as Record<CheckId, boolean>,
  rowLimit,
});
const brief = (findings: Finding[]): string[] => findings.map(({ check, severity, title, table, column }) => [check, severity, title.key, table, column].filter(Boolean).join(" | "));

// Like the worker (browserGlobals): mdb-reader's browser build uses the global Buffer
beforeAll(() => {
  vi.stubGlobal("Buffer", Buffer);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("diagnose with the real sample database", () => {
  it("reads all tables, counts objects and finds notes only", () => {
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
    expect(brief(report.findings)).toEqual(["names | info | names.brackets.columns.title | VERSION", "incident | info | incident.detected.title | STOERUNG"]);
  });

  it("also takes an ArrayBuffer", () => {
    const bytes = sampleBytes();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    expect(diagnose(buffer, only(["tables"])).tables).toHaveLength(3);
  });

  it("reports a truncated file as damaged", () => {
    const report = diagnose(sampleBytes().slice(0, 131072 - 5 * 4096 - 100), DEFAULT_OPTIONS);
    expect(report.verdict).toBe("damaged");
    expect(brief(report.findings).slice(0, 4)).toEqual([
      "header | error | header.truncated.title",
      "tables | error | tables.unreadable.title | STOERUNG",
      "tables | error | tables.unreadable.title | VERSION",
      "tables | error | tables.unreadable.title | ANLAGE",
    ]);
    expect(report.findings[2].detail.values?.text).toEqual(message("readError.pageMissing"));
    expect(report.tables.map(({ readRows, error }) => [readRows, error])).toEqual([
      [0, message("readError.raw", { text: "Trying to access beyond buffer length" })],
      [0, message("readError.raw", { text: "Page 27 does not exist" })],
      [0, message("readError.raw", { text: "Page 28 does not exist" })],
    ]);
  });

  it("does not open a file without an Access header", () => {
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
      { MSysObjects: { tableError: new Error("broken") } },
    );

  it("collects the findings of all checks, errors first", () => {
    const report = runChecks(damaged(), sampleBytes(), DEFAULT_OPTIONS);
    expect(report.verdict).toBe("damaged");
    expect(brief(report.findings)).toEqual([
      "tables | error | tables.rowsMissing.title | ARCHIV",
      "keys | error | keys.autoDuplicate.title | ARCHIV | ID",
      "objects | warning | objects.catalogUnreadable.title",
      "incident | warning | incident.noId.title | STOERUNG",
    ]);
    expect(report.tables).toEqual([
      { name: "STOERUNG", columns: ["MELDUNG"], headerRows: 1, readRows: 1, error: null },
      { name: "ARCHIV", columns: ["ID"], headerRows: 3, readRows: 2, error: message("tables.missingWhileReading", { count: 1 }) },
    ]);
    expect(report.lost).toBeNull();
    expect(report.incidentTable).toBe("without-id");
  });

  it("runs only the enabled checks", () => {
    const report = runChecks(damaged(), sampleBytes(), only(["keys", "names"]));
    expect(report.checks).toEqual(["keys", "names"]);
    expect(brief(report.findings)).toEqual(["keys | error | keys.autoDuplicate.title | ARCHIV | ID"]);
    expect(report.tables[1]).toEqual({ name: "ARCHIV", columns: ["ID"], headerRows: 3, readRows: 3, error: null });
    expect(report.lost).toBeNull();
    expect(report.incidentTable).toBe("absent");
  });

  it("reads no rows without checks and passes no judgement on rescuability", () => {
    const reader = fakeReader({ T: { columns: ["A"], rowCount: 2, dataError: new Error("never read") } }, catalog([]));
    expect(runChecks(reader, sampleBytes(), only([]))).toMatchObject({ verdict: "unchecked", findings: [], checks: [], tables: [{ name: "T", readRows: 2, error: null }] });
  });

  it("passes errors from reading the table catalog on to the caller", () => {
    const reader = {
      getTableNames: () => {
        throw new Error("Catalog broken");
      },
      getTable: () => {
        throw new Error("not reached");
      },
    } as unknown as Reader;
    expect(() => runChecks(reader, sampleBytes(), DEFAULT_OPTIONS)).toThrow("Catalog broken");
  });
});

describe("toBytes", () => {
  it("leaves a Uint8Array unchanged and wraps an ArrayBuffer", () => {
    const bytes = new Uint8Array(3);
    expect(toBytes(bytes)).toBe(bytes);
    expect(toBytes(new ArrayBuffer(2))).toEqual(new Uint8Array(2));
  });
});

describe("unreadableFindings", () => {
  it("names only the header error when it already explains everything", () => {
    expect(brief(unreadableFindings(new TextEncoder().encode("not a database"), new Error("Wrong page type")))).toEqual(["header | error | header.foreign.title"]);
  });

  it("explains why a badly truncated file is not readable", () => {
    const truncated = sampleBytes().slice(0, 4096 * 8 + 10);
    expect(() => diagnose(truncated, DEFAULT_OPTIONS)).toThrow("Page 17 does not exist");
    expect(brief(unreadableFindings(truncated, new Error("Page 17 does not exist")))).toEqual(["header | error | header.truncated.title"]);
  });

  it("adds the reader's reason when the header looks fine", () => {
    const findings = unreadableFindings(makeHeader({ signature: "Standard ACE DB", version: 3, encodingKey: [1, 2, 3, 4] }), new Error("Wrong password"));
    expect(brief(findings)).toEqual(["header | error | header.unreadable.title", "header | warning | header.encrypted.title"]);
    expect(findings[0].detail).toEqual(message("header.unreadable.detail", { described: message("readError.described", { text: message("readError.password"), raw: "Wrong password" }) }));
  });
});
