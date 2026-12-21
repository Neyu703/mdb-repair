import type { Column, Table, Value } from "mdb-reader";
import type { CheckOptions } from "./report";
import type { Reader, Row, TableScan } from "./checks/types";
import { errorText } from "./text";

/** What the enabled checks need from each table. */
export type ScanPlan = {
  /** Any table check needs rows. */
  readRows: boolean;
  /** The tables check compares every row with the header, so the shared read ignores rowLimit. */
  fullRead: boolean;
  /** 0 = all rows. */
  rowLimit: number;
};

export function scanPlan({ enabled, rowLimit }: CheckOptions): ScanPlan {
  return { readRows: enabled.tables || enabled.columns || enabled.keys || enabled.values, fullRead: enabled.tables, rowLimit };
}

const limitOf = (rowLimit: number): number | undefined => (rowLimit > 0 ? rowLimit : undefined);

type ColumnRead = { values: Value[] | null; error: string | null };

function unreadable(name: string, error: unknown): TableScan {
  return {
    name,
    columns: [],
    headerRows: 0,
    definitionError: errorText(error),
    rows: null,
    readError: null,
    values: () => null,
    columnError: () => null,
  };
}

function sharedRead(table: Table, plan: ScanPlan): { rows: Row[] | null; readError: string | null } {
  if (!plan.readRows) return { rows: null, readError: null };
  try {
    return { rows: table.getData<Row>(plan.fullRead ? undefined : { rowLimit: limitOf(plan.rowLimit) }), readError: null };
  } catch (error) {
    return { rows: null, readError: errorText(error) };
  }
}

/** Reads columns one by one, each at most once, to tell which column breaks a failed shared read. Reads as many rows as the shared read did, else a defect further down would go unnoticed. */
function columnReader(table: Table, rowLimit: number): (column: string) => ColumnRead {
  const cache = new Map<string, ColumnRead>();
  return (column) => {
    let read = cache.get(column);
    if (!read) {
      try {
        read = { values: table.getData<Row>({ columns: [column], rowLimit: limitOf(rowLimit) }).map((row) => row[column]), error: null };
      } catch (error) {
        read = { values: null, error: errorText(error) };
      }
      cache.set(column, read);
    }
    return read;
  };
}

export function scanTable(reader: Reader, name: string, plan: ScanPlan): TableScan {
  let table: Table;
  let columns: Column[];
  try {
    table = reader.getTable(name);
    columns = table.getColumns();
  } catch (error) {
    return unreadable(name, error);
  }
  const { rows, readError } = sharedRead(table, plan);
  const limited = rows && plan.rowLimit > 0 ? rows.slice(0, plan.rowLimit) : rows;
  const readColumn = columnReader(table, plan.fullRead ? 0 : plan.rowLimit);
  const columnValues = (column: string): Value[] | null => {
    const { values } = readColumn(column);
    return values && plan.rowLimit > 0 ? values.slice(0, plan.rowLimit) : values;
  };
  return {
    name,
    columns,
    headerRows: table.rowCount,
    definitionError: null,
    rows,
    readError,
    values: (column) => (limited ? limited.map((row) => row[column]) : columnValues(column)),
    columnError: (column) => (rows ? null : readColumn(column).error),
  };
}
