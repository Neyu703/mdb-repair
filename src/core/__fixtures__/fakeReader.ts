// Fake mdb-reader for the check tests: user tables come from getTableNames(), system tables only when asked for.
import { readFileSync } from "node:fs";
import type { Column, Value } from "mdb-reader";
import type { Reader, Row, TableScan } from "../checks/types";
import { scanTable } from "../scan";
import type { ScanPlan } from "../scan";

type Table = ReturnType<Reader["getTable"]>;

export type FakeColumn = Partial<Column> & { name: string };

export type FakeTable = {
  columns?: (FakeColumn | string)[];
  rowCount?: number;
  rows?: Row[];
  /** Thrown by every read. */
  dataError?: unknown;
  /** Thrown by any read that includes the column. */
  columnErrors?: Record<string, unknown>;
  /** Thrown only when a read that includes the column reaches the given zero-based row. */
  lateColumnErrors?: Record<string, { row: number; error: unknown }>;
};
export type FakeEntry = FakeTable | { tableError: unknown };

export function column(spec: FakeColumn | string): Column {
  const base: Column = { name: "", type: "text", size: 100, fixedLength: false, nullable: true, autoLong: false, autoUUID: false };
  return { ...base, ...(typeof spec === "string" ? { name: spec } : spec) };
}

type ReadOptions = { columns?: readonly string[]; rowLimit?: number };

export function fakeTable({ columns = [], rowCount, rows = [], dataError, columnErrors = {}, lateColumnErrors = {} }: FakeTable): Table {
  const definitions = columns.map(column);
  return {
    rowCount: rowCount ?? rows.length,
    getColumns: () => definitions,
    getColumnNames: () => definitions.map(({ name }) => name),
    getData: ({ columns: wanted, rowLimit }: ReadOptions = {}) => {
      if (dataError !== undefined) throw dataError;
      const names = wanted ?? definitions.map(({ name }) => name);
      const broken = names.find((name) => name in columnErrors);
      if (broken !== undefined) throw columnErrors[broken];
      const read = rows.slice(0, rowLimit ?? Infinity);
      const late = names.find((name) => name in lateColumnErrors && read.length > lateColumnErrors[name].row);
      if (late !== undefined) throw lateColumnErrors[late].error;
      return read.map((row) => Object.fromEntries(names.map((name) => [name, row[name] ?? null])));
    },
  } as unknown as Table;
}

export function fakeReader(user: Record<string, FakeEntry>, system: Record<string, FakeEntry> = {}): Reader {
  const all: Record<string, FakeEntry> = { ...system, ...user };
  return {
    getTableNames: (options?: { systemTables?: boolean }) => Object.keys(options?.systemTables ? system : user),
    getTable: (name: string) => {
      const entry = all[name];
      if (!entry) throw new Error(`Table ${name} not found`);
      if ("tableError" in entry) throw entry.tableError;
      return fakeTable(entry);
    },
  } as Reader;
}

export type CatalogEntry = { Name: string; Type: number; Database?: string | null };

export function catalog(rows: CatalogEntry[], relationships?: string[]): Record<string, FakeEntry> {
  const system: Record<string, FakeEntry> = { MSysObjects: { columns: ["Name", "Type", "Database"], rows: rows as unknown as Row[] } };
  if (relationships) system.MSysRelationships = { columns: ["szRelationship"], rows: relationships.map((szRelationship) => ({ szRelationship })) };
  return system;
}

export const values = (...list: Value[]): Row[] => list.map((value) => ({ V: value }));

export function sampleBytes(): Uint8Array {
  const file = readFileSync(new URL("./sample.mdb", import.meta.url));
  return new Uint8Array(file.buffer, file.byteOffset, file.byteLength);
}

/** Scans one fake table like the engine would, with every row and no limit unless given. */
export function scanOf(entry: FakeEntry, plan: Partial<ScanPlan> = {}, name = "T"): TableScan {
  return scanTable(fakeReader({ [name]: entry }), name, { readRows: true, fullRead: true, rowLimit: 0, ...plan });
}
