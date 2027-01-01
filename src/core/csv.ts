// Turns the readable rows of a table into CSV. Runs in the worker.
import type { Value } from "mdb-reader";
import type { Reader, Row } from "./checks/types";

export type CsvDelimiter = "," | ";";

/** What could be rescued of one table. */
export type RescuedTable = {
  name: string;
  columns: string[];
  rows: Row[];
  /** Row count stored in the table header. */
  headerRows: number;
  /** Columns left out because they cannot be read. */
  dropped: string[];
};

function read(run: () => Row[]): Row[] | null {
  try {
    return run();
  } catch {
    return null;
  }
}

/** The longest run of rows from the start that reads without an error. */
function readablePrefix(attempt: (rowLimit: number) => Row[] | null, headerRows: number): Row[] {
  let best: Row[] = [];
  let low = 1;
  let high = headerRows;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const rows = attempt(middle);
    if (rows) {
      best = rows;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

/**
 * Reads as much of a table as possible: everything, else without the broken columns, else the rows before the
 * first damaged spot. Returns null when not even the table definition can be read.
 */
export function rescueTable(reader: Reader, name: string): RescuedTable | null {
  try {
    const table = reader.getTable(name);
    const all = table.getColumnNames();
    const headerRows = table.rowCount;
    const full = read(() => table.getData<Row>());
    if (full) return { name, columns: all, rows: full, headerRows, dropped: [] };
    const readable = all.filter((column) => read(() => table.getData<Row>({ columns: [column] })) !== null);
    // With no column readable on its own the rows themselves are the problem, so all columns stay
    const columns = readable.length > 0 ? readable : all;
    const dropped = all.filter((column) => !columns.includes(column));
    const rows =
      read(() => table.getData<Row>({ columns })) ??
      readablePrefix((rowLimit) => read(() => table.getData<Row>({ columns, rowLimit })), headerRows);
    return { name, columns, rows, headerRows, dropped };
  } catch {
    return null;
  }
}

function text(value: Value | undefined): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 19).replace("T", " ");
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** RFC 4180 with a byte order mark, so Excel reads umlauts correctly. Binary values are Base64. */
export function toCsv({ columns, rows }: Pick<RescuedTable, "columns" | "rows">, delimiter: CsvDelimiter): string {
  const needsQuotes = new RegExp(`["\\r\\n${delimiter}]`);
  const cell = (value: string): string => (needsQuotes.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  const line = (values: string[]): string => values.map(cell).join(delimiter);
  const lines = [line(columns), ...rows.map((row) => line(columns.map((column) => text(row[column]))))];
  return `\ufeff${lines.join("\r\n")}\r\n`;
}
