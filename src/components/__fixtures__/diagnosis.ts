import { message } from "../../core/message";
import { CHECK_IDS, DEFAULT_OPTIONS } from "../../core/report";
import type { CheckOptions, Diagnosis, FileFacts, Finding, LostObjects, TableReport } from "../../core/report";
import type { FileInfo } from "../../store/diagnosis";

/** Fake diagnosis data for UI tests, independent of the real check engine. */
export const nothingLost: LostObjects = { queries: 0, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 0 };

export const facts = (overrides: Partial<FileFacts> = {}): FileFacts => ({
  format: "Jet 4 (Access 2000–2003)",
  pageSize: 4096,
  size: 14_155_776,
  creationDate: null,
  hasPassword: false,
  ...overrides,
});

export const table = (overrides: Partial<TableReport> = {}): TableReport => ({
  name: "STOERUNG",
  columns: ["ID", "MELDUNG"],
  headerRows: 3,
  readRows: 3,
  error: null,
  ...overrides,
});

export const finding = (overrides: Partial<Finding> = {}): Finding => ({
  check: "values",
  severity: "warning",
  title: message("values.impossibleDate.title"),
  detail: message("values.impossibleDate.detail", { affected: "1 value is affected", row: 1 }),
  ...overrides,
});

export const diagnosis = (overrides: Partial<Diagnosis> = {}): Diagnosis => ({
  verdict: "rescuable",
  file: facts(),
  tables: [table()],
  findings: [],
  lost: nothingLost,
  incidentTable: "with-id",
  checks: [...CHECK_IDS],
  ...overrides,
});

export const fileInfo = (overrides: Partial<FileInfo> = {}): FileInfo => ({ name: "Customers.mdb", size: 14_155_776, modified: 1_700_000_000_000, ...overrides });

export const options = (overrides: Partial<CheckOptions> = {}): CheckOptions => ({ ...DEFAULT_OPTIONS, ...overrides });
