import type MDBReader from "mdb-reader";
import type { Column, Value } from "mdb-reader";
import { message } from "../message";
import type { MessageKey, MessageValue } from "../message";
import type { CheckId, CheckOptions, Finding, IncidentTable, LostObjects, Severity, TableReport } from "../report";

export type Reader = Pick<MDBReader, "getTableNames" | "getTable">;
export type Row = Record<string, Value>;

/** One user table as the engine read it; lives only while the table checks of that table run. */
export type TableScan = {
  name: string;
  /** Empty when the definition is unreadable. */
  columns: Column[];
  /** Row count stored in the table header. */
  headerRows: number;
  /** Why the table definition could not be read; columns and rows are then empty. */
  definitionError: string | null;
  /** The shared read: every row with the tables check, else at most rowLimit; null when it threw or was not needed. */
  rows: Row[] | null;
  /** Why the shared read threw. */
  readError: string | null;
  /** One column's values (at most rowLimit) for the value checks; read on its own when the shared read threw, null when unreadable. */
  values: (column: string) => readonly Value[] | null;
  /** Why the column cannot be read on its own; null when it can or the shared read worked. */
  columnError: (column: string) => string | null;
};

export type CheckContext = {
  bytes: Uint8Array;
  reader: Reader;
  options: CheckOptions;
  /** Every user table, also when the tables check is off (then without verified row counts). */
  tables: TableReport[];
};

/** File checks may hand back parts of the diagnosis besides their findings. */
export type CheckOutput = { findings: Finding[]; lost?: LostObjects | null; incidentTable?: IncidentTable };

/**
 * A check has a file part (runs once, after all tables were scanned) and/or a table part (runs per table on the
 * shared scan, so a 1 GB file is read once and only one table's rows are in memory at a time).
 */
export type Check = {
  id: CheckId;
  run?: (context: CheckContext) => CheckOutput;
  runTable?: (scan: TableScan, options: CheckOptions) => Finding[];
};

type Where = { table?: string; column?: string };

/** Keys that have both `<key>.title` and `<key>.detail` in the translations. */
type TitleKey<Key extends string> = Key extends `${infer Base}.title` ? (`${Base}.detail` extends MessageKey ? Base : never) : never;
export type FindingKey = TitleKey<MessageKey>;

/** A finding is named by a key; its title and detail are the messages `<key>.title` and `<key>.detail`. */
export function finding(check: CheckId, severity: Severity, key: FindingKey, { values, ...where }: Where & { values?: Record<string, MessageValue> } = {}): Finding {
  return { check, severity, title: message(`${key}.title`), detail: message(`${key}.detail`, values), ...where };
}
