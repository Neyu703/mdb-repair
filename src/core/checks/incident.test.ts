import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../report";
import type { TableReport } from "../report";
import { fakeReader } from "../__fixtures__/fakeReader";
import { findIncidentTable, incidentCheck } from "./incident";

const table = (name: string, columns: string[]): TableReport => ({ name, columns, headerRows: 0, readRows: 0, error: null });
const run = (tables: TableReport[]) => incidentCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}), options: DEFAULT_OPTIONS, tables });

describe("findIncidentTable", () => {
  it("erkennt STOERUNG mit Spalte ID unabhängig von der Großschreibung", () => {
    expect(findIncidentTable([table("Andere", []), table("Stoerung", ["Meldung", "Id"])])).toBe("with-id");
  });

  it("erkennt STOERUNG ohne Spalte ID", () => {
    expect(findIncidentTable([table("STOERUNG", ["MELDUNG", "ANLAGE_ID"])])).toBe("without-id");
  });

  it("meldet eine fehlende Tabelle STOERUNG", () => {
    expect(findIncidentTable([table("VERSION", ["ID"])])).toBe("absent");
    expect(findIncidentTable([])).toBe("absent");
  });
});

describe("incidentCheck", () => {
  it("liefert den Befund und einen passenden Hinweis", () => {
    expect(run([])).toEqual({ incidentTable: "absent", findings: [] });
    expect(run([table("STOERUNG", ["ID"])])).toMatchObject({ incidentTable: "with-id", findings: [{ severity: "info", table: "STOERUNG" }] });
    expect(run([table("STOERUNG", [])])).toMatchObject({ incidentTable: "without-id", findings: [{ severity: "warning", title: "STOERUNG ohne Spalte ID" }] });
  });
});
