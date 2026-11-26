import { Buffer } from "buffer";
import MDBReader from "mdb-reader";

export type TableSummary = {
  name: string;
  metadata: { rows: number; columns: string[] } | null;
};

export type Diagnosis = {
  tables: TableSummary[];
  incidentId: "no-table" | "missing" | "present" | "unreadable";
};

export function diagnose(bytes: ArrayBuffer): Diagnosis {
  const reader = new MDBReader(Buffer.from(bytes) as ConstructorParameters<typeof MDBReader>[0]);
  const tables = reader.getTableNames().map((name): TableSummary => {
    try {
      const table = reader.getTable(name);
      return { name, metadata: { rows: table.rowCount, columns: table.getColumnNames() } };
    } catch {
      return { name, metadata: null };
    }
  });

  const incident = tables.find(({ name }) => name.toUpperCase() === "STOERUNG");
  if (!incident) {
    return { tables, incidentId: "no-table" };
  }
  if (!incident.metadata) {
    return { tables, incidentId: "unreadable" };
  }
  const hasId = incident.metadata.columns.some((name) => name.toUpperCase() === "ID");
  return { tables, incidentId: hasId ? "present" : "missing" };
}
