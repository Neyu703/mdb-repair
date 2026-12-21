import { describe, expect, it } from "vitest";
import { message } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import type { TableReport } from "../report";
import { fakeReader } from "../__fixtures__/fakeReader";
import { findIncidentTable, incidentCheck } from "./incident";

const table = (name: string, columns: string[]): TableReport => ({ name, columns, headerRows: 0, readRows: 0, error: null });
const run = (tables: TableReport[]) => incidentCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}), options: DEFAULT_OPTIONS, tables });

describe("findIncidentTable", () => {
  it("recognises STOERUNG with a column ID regardless of case", () => {
    expect(findIncidentTable([table("Other", []), table("Stoerung", ["Message", "Id"])])).toBe("with-id");
  });

  it("recognises STOERUNG without a column ID", () => {
    expect(findIncidentTable([table("STOERUNG", ["MESSAGE", "ANLAGE_ID"])])).toBe("without-id");
  });

  it("reports a missing table STOERUNG", () => {
    expect(findIncidentTable([table("VERSION", ["ID"])])).toBe("absent");
    expect(findIncidentTable([])).toBe("absent");
  });
});

describe("incidentCheck", () => {
  it("delivers the finding and a matching note", () => {
    expect(run([])).toEqual({ incidentTable: "absent", findings: [] });
    expect(run([table("STOERUNG", ["ID"])])).toMatchObject({ incidentTable: "with-id", findings: [{ severity: "info", table: "STOERUNG" }] });
    expect(run([table("STOERUNG", [])])).toMatchObject({ incidentTable: "without-id", findings: [{ severity: "warning", title: message("incident.noId.title") }] });
  });
});
