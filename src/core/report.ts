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

/** Objects the repair script cannot carry over on the rebuild path. */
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

/** "unchecked": no error found, but the tables check did not run, so nothing says the data is readable. */
export type Verdict = "rescuable" | "damaged" | "unchecked";

export type Severity = "error" | "warning" | "info";

/** Every check module has one id; the UI uses it for the option switches and grouping. */
export const CHECK_IDS = ["header", "tables", "columns", "keys", "values", "objects", "names", "incident"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/** One problem or fact a check found. Texts are German and shown as they are. */
export type Finding = {
  check: CheckId;
  severity: Severity;
  /** Short headline, e.g. "Datei ist abgeschnitten". */
  title: string;
  /** Full sentence(s): what it means and what to do. */
  detail: string;
  table?: string;
  column?: string;
};

/** What the file header says, read before mdb-reader opens the file. */
export type FileFacts = {
  /** "Jet 3 (Access 97)", "Jet 4 (Access 2000–2003)", "ACE 12 (Access 2007)", …; null when the header is unknown. */
  format: string | null;
  /** 2048 for Jet 3, 4096 otherwise; null when the header is unknown. */
  pageSize: number | null;
  size: number;
  /** null when the database is not readable. */
  creationDate: string | null;
  /** True when a database password is set (Jet 3/4 obfuscation, not real encryption). */
  hasPassword: boolean;
};

export type CheckOptions = {
  /** Checks switched off are skipped completely. */
  enabled: Record<CheckId, boolean>;
  /** Value checks (keys, values) read every row of every column; at most this many rows per table, 0 = all. */
  rowLimit: number;
};

export const DEFAULT_OPTIONS: CheckOptions = {
  enabled: { header: true, tables: true, columns: true, keys: true, values: true, objects: true, names: true, incident: true },
  rowLimit: 0,
};

/** Shown in the options panel; deep checks read every value and take longer on big files. */
export const CHECK_INFO: Record<CheckId, { label: string; description: string; deep: boolean }> = {
  header: { label: "Dateikopf", description: "Format, Seitengröße, abgeschnittene Datei, 2-GB-Grenze, Kennwort", deep: false },
  tables: { label: "Tabellen", description: "Jede Zeile jeder Tabelle lesen und mit dem Tabellenkopf vergleichen", deep: false },
  columns: { label: "Spalten", description: "Bei Lesefehlern die kaputte Spalte eingrenzen, unbekannte Spaltentypen", deep: true },
  keys: { label: "Schlüssel", description: "Doppelte oder leere Werte in AutoWert- und ID-Spalten", deep: true },
  values: { label: "Werte", description: "Unmögliche Datumswerte und Zeichensalat in Textspalten", deep: true },
  objects: { label: "Objekte", description: "Abfragen, Formulare, Berichte, Makros, VBA, Beziehungen, verknüpfte Tabellen", deep: false },
  names: { label: "Namen", description: "Tabellen- und Spaltennamen, die in SQL Ärger machen", deep: false },
  incident: { label: "Störungsprogramm", description: "Tabelle STOERUNG mit Spalte ID für den Index Id", deep: false },
};

export type Diagnosis = {
  verdict: Verdict;
  file: FileFacts;
  tables: TableReport[];
  findings: Finding[];
  /** null when the object catalog (MSysObjects) cannot be read or the check is off. */
  lost: LostObjects | null;
  incidentTable: IncidentTable;
  /** Checks that actually ran, so the UI can say what was not checked. */
  checks: CheckId[];
};

/** Message from the page to the worker. */
export type WorkerRequest = { file: Blob; options: CheckOptions };

/** Unreadable files still get the header findings, so the user learns why. */
export type WorkerResult = { report: Diagnosis } | { error: string; findings: Finding[] };

export function totalLost(lost: LostObjects): number {
  return Object.values(lost).reduce((sum, count) => sum + count, 0);
}

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Errors first, then warnings, then infos; stable within a severity. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}

/** Any error finding makes the file damaged; warnings and infos do not. "Rescuable" needs the tables check, it is the one that reads every row. */
export function verdictOf(findings: Finding[], checks: CheckId[]): Verdict {
  if (findings.some(({ severity }) => severity === "error")) return "damaged";
  return checks.includes("tables") ? "rescuable" : "unchecked";
}
