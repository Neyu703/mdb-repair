import { describe, expect, it } from "vitest";
import { message, messageList, quotedList } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import { catalog, fakeReader } from "../__fixtures__/fakeReader";
import type { CatalogEntry, FakeEntry } from "../__fixtures__/fakeReader";
import { objectsCheck } from "./objects";

const entry = (Name: string, Type: number, Database: string | null = null): CatalogEntry => ({ Name, Type, Database });
const run = (system: Record<string, FakeEntry>) =>
  objectsCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}, system), options: DEFAULT_OPTIONS, tables: [] }) ?? { findings: [] };

describe("objectsCheck: lost objects", () => {
  it("counts queries, forms, reports, macros and modules and ignores other types", () => {
    const rows = [
      entry("Query1", 5),
      entry("Form1", -32768),
      entry("Form2", -32768),
      entry("Report1", -32764),
      entry("Macro1", -32766),
      entry("Module1", -32761),
      entry("Module2", -32761),
      entry("Module3", -32761),
      entry("Table1", 1),
    ];
    const output = run(catalog(rows, []));
    expect(output.lost).toEqual({ queries: 1, forms: 2, reports: 1, macros: 1, modules: 3, relationships: 0 });
    expect(output.findings).toMatchObject([{ check: "objects", severity: "info", title: message("objects.fallback.title") }]);
    expect(output.findings[0].detail).toEqual(
      message("objects.fallback.detail", {
        atRisk: messageList([message("units.forms", { count: 2 }), message("units.reports", { count: 1 }), message("units.macros", { count: 1 }), message("units.modules", { count: 3 })]),
      }),
    );
  });

  it("does not count hidden ~sq_ queries", () => {
    const rows = [entry("Query1", 5), entry("~sq_fForm1", 5), entry("~sq_rReport1", 5)];
    expect(run(catalog(rows)).lost?.queries).toBe(1);
  });

  it("counts every relationship once and ignores MSys relationships", () => {
    const relationships = ["fk_a", "fk_a", "fk_b", "MSysNavPaneGroupsMSysNavPaneGroupToObjects"];
    expect(run(catalog([], relationships)).lost?.relationships).toBe(2);
  });

  it("reports nothing when there are only queries and relationships", () => {
    expect(run(catalog([entry("Query1", 5)], ["fk"]))).toEqual({
      lost: { queries: 1, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 1 },
      findings: [],
    });
  });
});

describe("objectsCheck: linked tables and leftovers", () => {
  it("warns about linked tables and names their source", () => {
    const rows = [entry("Customers", 6, "\\\\server\\data.mdb"), entry("Places", 6, "\\\\server\\data.mdb"), entry("Old", 6), entry("Sql", 4)];
    const { findings } = run(catalog(rows));
    expect(findings).toMatchObject([
      { severity: "warning", title: message("objects.linked.title") },
      { severity: "warning", title: message("objects.odbc.title") },
    ]);
    expect(findings[0].detail).toEqual(
      message("objects.linked.detail", {
        located: message("objects.notInFile", { count: 3 }),
        names: quotedList(["Customers", "Places", "Old"]),
        from: message("objects.linkedFrom", { sources: quotedList(["\\\\server\\data.mdb"], 3) }),
      }),
    );
    expect(findings[1].detail).toEqual(message("objects.odbc.detail", { located: message("objects.onServer", { count: 1 }), names: quotedList(["Sql"]) }));
  });

  it("names no source when none is known", () => {
    expect(run(catalog([entry("Old", 6)])).findings[0].detail.values?.from).toBe("");
  });

  it("points out ~TMP tables", () => {
    expect(run(catalog([entry("~TMPCLP12345", 1), entry("~tmp", 5)])).findings).toMatchObject([{ severity: "info", title: message("objects.leftovers.title") }]);
  });
});

describe("objectsCheck: unreadable catalog", () => {
  it("warns when MSysObjects is not readable", () => {
    for (const system of [{ MSysObjects: { tableError: new Error("broken") } }, { MSysObjects: { dataError: "broken" } }]) {
      const output = run(system);
      expect(output.lost).toBeNull();
      expect(output.findings).toMatchObject([{ severity: "warning", title: message("objects.catalogUnreadable.title") }]);
    }
  });

  it("warns when MSysRelationships is not readable", () => {
    const system = { ...catalog([]), MSysRelationships: { dataError: new Error("broken") } };
    expect(run(system).lost).toBeNull();
  });
});
