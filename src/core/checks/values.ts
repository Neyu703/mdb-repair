import type { Column, Value } from "mdb-reader";
import type { Finding } from "../report";
import { message } from "../message";
import { finding } from "./types";
import type { Check, FindingKey, TableScan } from "./types";

/** Access stores dates from 1.1.100 to 31.12.9999; anything else means the bytes are not a date. */
export function isImpossibleDate(value: Value): boolean {
  if (!(value instanceof Date)) return false;
  const year = value.getUTCFullYear();
  return Number.isNaN(year) || year < 100 || year > 9999;
}

// Tab, line feed and carriage return are normal in memos; other control characters and U+FFFD are not
const GARBLED = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/;

export function isGarbledText(value: Value): boolean {
  return typeof value === "string" && GARBLED.test(value);
}

type Rule = { test: (value: Value) => boolean; severity: Finding["severity"]; key: FindingKey };

const GARBLED_RULE: Rule = { test: isGarbledText, severity: "warning", key: "values.garbled" };

const RULES: Partial<Record<Column["type"], Rule>> = {
  datetime: { test: isImpossibleDate, severity: "warning", key: "values.impossibleDate" },
  text: GARBLED_RULE,
  memo: GARBLED_RULE,
};

function columnFindings(scan: TableScan, column: Column): Finding[] {
  const rule = RULES[column.type];
  const values = rule && scan.values(column.name);
  if (!rule || !values) return [];
  let count = 0;
  let first = -1;
  values.forEach((value, index) => {
    if (rule.test(value)) {
      count++;
      if (first < 0) first = index;
    }
  });
  if (count === 0) return [];
  return [finding("values", rule.severity, rule.key, { values: { affected: message("values.affected", { count }), row: first + 1 }, table: scan.name, column: column.name })];
}

function runTable(scan: TableScan): Finding[] {
  return scan.columns.flatMap((column) => columnFindings(scan, column));
}

export const valuesCheck: Check = { id: "values", runTable };
