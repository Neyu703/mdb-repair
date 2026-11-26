// Diagnosis result types and helpers without the database reader, so the UI bundle stays free of it.

export type TableReport = {
  name: string;
  columns: string[];
  /** Row count stored in the table header. */
  headerRows: number;
  /** Rows that could actually be read; differs from headerRows when data pages are damaged. */
  readRows: number;
  /** Why the table could not be read completely, null when it could. */
  error: string | null;
};

/** Objects the repair script cannot carry over. */
export type LostObjects = {
  queries: number;
  forms: number;
  reports: number;
  macros: number;
  modules: number;
  relationships: number;
};

/** STOERUNG gets the index Id on its column ID from the repair script. */
export type IncidentTable = "absent" | "with-id" | "without-id";

export type Verdict = "rescuable" | "damaged";

export type Diagnosis = {
  verdict: Verdict;
  tables: TableReport[];
  /** null when the object catalog (MSysObjects) cannot be read. */
  lost: LostObjects | null;
  incidentTable: IncidentTable;
};

export function totalLost(lost: LostObjects): number {
  return Object.values(lost).reduce((sum, count) => sum + count, 0);
}
