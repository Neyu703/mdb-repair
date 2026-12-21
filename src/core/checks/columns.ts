import type { Column } from "mdb-reader";
import type { Finding } from "../report";
import { quotedList } from "../message";
import { describeError } from "../readErrors";
import { finding } from "./types";
import type { Check, TableScan } from "./types";

/** Text sizes are bytes: at most 255 characters, two bytes each from Jet 4 on. */
const MAX_TEXT_BYTES = 510;

function brokenColumnFindings(scan: TableScan): Finding[] {
  const broken = scan.columns.flatMap(({ name }) => {
    const error = scan.columnError(name);
    return error === null ? [] : [{ name, error }];
  });
  if (broken.length === 0) return [finding("columns", "info", "columns.noSingle", { table: scan.name })];
  if (broken.length === scan.columns.length) {
    // Not a column problem: the tables check already reports the broken pages as an error
    return [finding("columns", "info", "columns.allAffected", { values: { described: describeError(broken[0].error) }, table: scan.name })];
  }
  return broken.map(({ name, error }) => finding("columns", "error", "columns.unreadable", { values: { described: describeError(error) }, table: scan.name, column: name }));
}

function typeFindings(table: string, columns: Column[]): Finding[] {
  const named = (type: Column["type"]): string[] => columns.filter((column) => column.type === type).map(({ name }) => name);
  const complex = named("complex");
  const ole = named("ole");
  return [
    ...(complex.length > 0 ? [finding("columns", "info", "columns.complex", { values: { columns: quotedList(complex) }, table })] : []),
    ...(ole.length > 0 ? [finding("columns", "info", "columns.ole", { values: { columns: quotedList(ole) }, table })] : []),
  ];
}

function sizeFindings(table: string, columns: Column[]): Finding[] {
  return columns
    .filter(({ type, size }) => type === "text" && (size === 0 || size > MAX_TEXT_BYTES))
    .map(({ name, size }) => finding("columns", "warning", "columns.implausible", { values: { size, max: MAX_TEXT_BYTES }, table, column: name }));
}

function runTable(scan: TableScan): Finding[] {
  const broken = scan.readError === null ? [] : brokenColumnFindings(scan);
  return [...broken, ...sizeFindings(scan.name, scan.columns), ...typeFindings(scan.name, scan.columns)];
}

export const columnsCheck: Check = { id: "columns", runTable };
