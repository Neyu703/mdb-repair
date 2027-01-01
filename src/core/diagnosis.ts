import { Buffer } from "buffer";
import MDBReader from "mdb-reader";
import { CHECK_IDS, sortFindings, verdictOf } from "./report";
import type { CheckId, CheckOptions, Diagnosis, Finding, IncidentTable, LostObjects, Progress, TableReport } from "./report";
import { CHECKS } from "./checks";
import { fileFacts, headerFindings } from "./checks/header";
import { tableReport } from "./checks/tables";
import { finding } from "./checks/types";
import type { Check, CheckOutput, Reader } from "./checks/types";
import { describeError } from "./readErrors";
import { scanPlan, scanTable } from "./scan";
import { errorText } from "./text";

export type { Reader } from "./checks/types";

export type OnProgress = (progress: Progress) => void;

export function toBytes(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/** Throws when the file is no readable Access database. Shares the bytes, no copy. */
export function openDatabase(data: Uint8Array | ArrayBuffer, password?: string): Reader {
  const bytes = toBytes(data);
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return new MDBReader(buffer as ConstructorParameters<typeof MDBReader>[0], { password });
}

type Collected = { findings: Record<CheckId, Finding[]>; tables: TableReport[] };

/** Table phase: one table at a time, all table checks on the same read, so only one table's rows are in memory. */
function scanTables(reader: Reader, checks: readonly Check[], options: CheckOptions, onProgress?: OnProgress): Collected {
  const findings = Object.fromEntries(CHECK_IDS.map((id) => [id, [] as Finding[]])) as Record<CheckId, Finding[]>;
  const plan = scanPlan(options);
  const names = reader.getTableNames();
  const tables = names.map((name, done) => {
    onProgress?.({ done, total: names.length, table: name });
    const scan = scanTable(reader, name, plan);
    for (const { id, runTable } of checks) {
      if (runTable) findings[id].push(...runTable(scan, options));
    }
    return tableReport(scan, options.enabled.tables);
  });
  return { findings, tables };
}

/**
 * Runs the enabled checks on an opened database. Table list, columns and header row counts are always read
 * (cheap, from the definitions); rows only when a table check needs them. Throws when even the table catalog
 * is unreadable.
 */
export function runChecks(reader: Reader, data: Uint8Array | ArrayBuffer, options: CheckOptions, onProgress?: OnProgress): Diagnosis {
  const bytes = toBytes(data);
  const checks = CHECKS.filter(({ id }) => options.enabled[id]);
  const { findings, tables } = scanTables(reader, checks, options, onProgress);
  let lost: LostObjects | null = null;
  let incidentTable: IncidentTable = "absent";
  for (const { id, run } of checks) {
    const output: CheckOutput = run ? run({ bytes, reader, options, tables }) : { findings: [] };
    findings[id].push(...output.findings);
    if (output.lost !== undefined) lost = output.lost;
    if (output.incidentTable !== undefined) incidentTable = output.incidentTable;
  }
  const sorted = sortFindings(CHECK_IDS.flatMap((id) => findings[id]));
  const ids = checks.map(({ id }) => id);
  return { verdict: verdictOf(sorted, ids), file: fileFacts(bytes), tables, findings: sorted, lost, incidentTable, checks: ids };
}

/** Opens the bytes and runs the enabled checks; throws when the file cannot be opened at all. */
export function diagnose(data: Uint8Array | ArrayBuffer, options: CheckOptions, password?: string, onProgress?: OnProgress): Diagnosis {
  return runChecks(openDatabase(data, password), data, options, onProgress);
}

/** Header findings for a file mdb-reader refused, plus the reader's own reason when the header looks fine. */
export function unreadableFindings(data: Uint8Array | ArrayBuffer, error: unknown): Finding[] {
  const header = headerFindings(toBytes(data));
  if (header.some(({ severity }) => severity === "error")) return sortFindings(header);
  const reason = finding("header", "error", "header.unreadable", { values: { described: describeError(errorText(error)) } });
  return sortFindings([...header, reason]);
}
