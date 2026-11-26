import { Buffer } from "buffer";
import MDBReader from "mdb-reader";
import type { Diagnosis, IncidentTable, LostObjects, TableReport } from "./report";

type Reader = Pick<MDBReader, "getTableNames" | "getTable">;

// Object types in MSysObjects (Access internals, stable since Jet 3)
const QUERY = 5;
const FORM = -32768;
const REPORT = -32764;
const MACRO = -32766;
const MODULE = -32761;

export function openDatabase(bytes: ArrayBuffer): Reader {
  return new MDBReader(Buffer.from(bytes) as ConstructorParameters<typeof MDBReader>[0]);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readTable(reader: Reader, name: string): TableReport {
  let columns: string[] = [];
  let headerRows = 0;
  try {
    const table = reader.getTable(name);
    columns = table.getColumnNames();
    headerRows = table.rowCount;
    const readRows = table.getData().length;
    const error = readRows === headerRows ? null : `${headerRows - readRows} Zeilen fehlen beim Lesen`;
    return { name, columns, headerRows, readRows, error };
  } catch (error) {
    return { name, columns, headerRows, readRows: 0, error: errorText(error) };
  }
}

export function countLostObjects(reader: Reader): LostObjects | null {
  try {
    const objects = reader.getTable("MSysObjects").getData<{ Name: string; Type: number }>({ columns: ["Name", "Type"] });
    // "~sq_…" are hidden queries behind forms and reports; they disappear together with them
    const visible = objects.filter(({ Name }) => !Name.startsWith("~"));
    const count = (type: number): number => visible.filter(({ Type }) => Type === type).length;
    return {
      queries: count(QUERY),
      forms: count(FORM),
      reports: count(REPORT),
      macros: count(MACRO),
      modules: count(MODULE),
      relationships: countRelationships(reader),
    };
  } catch {
    return null;
  }
}

function countRelationships(reader: Reader): number {
  if (!reader.getTableNames({ normalTables: false, systemTables: true }).includes("MSysRelationships")) return 0;
  const rows = reader.getTable("MSysRelationships").getData<{ szRelationship: string }>({ columns: ["szRelationship"] });
  // One row per column pair, so count the relationship names
  return new Set(rows.map(({ szRelationship }) => szRelationship).filter((name) => !name.startsWith("MSys"))).size;
}

export function findIncidentTable(tables: TableReport[]): IncidentTable {
  const incident = tables.find(({ name }) => name.toUpperCase() === "STOERUNG");
  if (!incident) return "absent";
  return incident.columns.some((name) => name.toUpperCase() === "ID") ? "with-id" : "without-id";
}

/** Reads every table completely; throws when not even the table catalog is readable. */
export function diagnose(reader: Reader): Diagnosis {
  const tables = reader.getTableNames().map((name) => readTable(reader, name));
  return {
    verdict: tables.every(({ error }) => error === null) ? "rescuable" : "damaged",
    tables,
    lost: countLostObjects(reader),
    incidentTable: findIncidentTable(tables),
  };
}
