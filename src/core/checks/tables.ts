import type { Finding, TableReport } from "../report";
import { message } from "../message";
import { explainError } from "../readErrors";
import { finding } from "./types";
import type { Check, FindingKey, TableScan } from "./types";

function errorFinding(scan: TableScan, key: FindingKey, raw: string): Finding {
  const { key: explanation, damage } = explainError(raw);
  // Only a damaged table warns that the repair script may abort; "unsupported" says the file may be fine
  const consequence = damage ? message("tables.consequence") : "";
  return finding("tables", damage ? "error" : "warning", key, { values: { text: message(explanation), consequence, raw }, table: scan.name });
}

function countFindings({ name, rows, headerRows }: TableScan): Finding[] {
  if (!rows || rows.length === headerRows) return [];
  if (rows.length < headerRows) {
    const missing = headerRows - rows.length;
    return [
      finding("tables", "error", "tables.rowsMissing", {
        values: { headerRows: message("units.rows", { count: headerRows }), readRows: rows.length, stuck: message("tables.rowsOnBadPages", { count: missing }) },
        table: name,
      }),
    ];
  }
  return [finding("tables", "warning", "tables.countOutdated", { values: { readRows: message("units.rows", { count: rows.length }), headerRows }, table: name })];
}

function runTable(scan: TableScan): Finding[] {
  if (scan.definitionError !== null) return [errorFinding(scan, "tables.definitionUnreadable", scan.definitionError)];
  if (scan.readError !== null) return [errorFinding(scan, "tables.unreadable", scan.readError)];
  return countFindings(scan);
}

/**
 * Without the tables check the rows are not verified: readRows then repeats headerRows and only a broken
 * definition sets error, so the UI does not show unchecked tables as damaged.
 */
export function tableReport(scan: TableScan, checked: boolean): TableReport {
  const base = { name: scan.name, columns: scan.columns.map(({ name }) => name), headerRows: scan.headerRows };
  if (scan.definitionError !== null) return { ...base, readRows: 0, error: message("readError.raw", { text: scan.definitionError }) };
  if (!checked) return { ...base, readRows: scan.headerRows, error: null };
  const readRows = scan.rows?.length ?? 0;
  const missing = scan.headerRows - readRows;
  if (scan.readError !== null) return { ...base, readRows, error: message("readError.raw", { text: scan.readError }) };
  return { ...base, readRows, error: missing > 0 ? message("tables.missingWhileReading", { count: missing }) : null };
}

export const tablesCheck: Check = { id: "tables", runTable };
