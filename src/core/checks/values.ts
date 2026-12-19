import type { Column, Value } from "mdb-reader";
import type { Finding } from "../report";
import { formatNumber, plural } from "../text";
import { finding } from "./types";
import type { Check, TableScan } from "./types";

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

type Rule = { test: (value: Value) => boolean; severity: Finding["severity"]; title: string; meaning: string };

const RULES: Partial<Record<Column["type"], Rule>> = {
  datetime: {
    test: isImpossibleDate,
    severity: "warning",
    title: "Unmögliches Datum",
    meaning: "Das Datum liegt außerhalb dessen, was Access speichern kann. Das deutet auf eine beschädigte Datenseite.",
  },
  text: { test: isGarbledText, severity: "warning", title: "Zeichensalat", meaning: "Der Text enthält Steuer- oder Ersatzzeichen. Das deutet auf beschädigte Daten." },
  memo: { test: isGarbledText, severity: "warning", title: "Zeichensalat", meaning: "Der Text enthält Steuer- oder Ersatzzeichen. Das deutet auf beschädigte Daten." },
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
  const detail = `${plural(count, "Wert ist", "Werte sind")} betroffen, zuerst in Zeile ${formatNumber(first + 1)}. ${rule.meaning}`;
  return [finding("values", rule.severity, rule.title, detail, { table: scan.name, column: column.name })];
}

function runTable(scan: TableScan): Finding[] {
  return scan.columns.flatMap((column) => columnFindings(scan, column));
}

export const valuesCheck: Check = { id: "values", runTable };
