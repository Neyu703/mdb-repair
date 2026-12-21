import type { Finding, TableReport } from "../report";
import { quotedList } from "../message";
import { finding } from "./types";
import type { Check, CheckContext, CheckOutput } from "./types";

const MAX_LENGTH = 64;
// Access refuses . ! [ ] ` and control characters in names and a leading space; it trims trailing ones itself
const FORBIDDEN = /[.![\]`\u0000-\u001F]|^ /;
/** Letters, digits and underscore, not starting with a digit: usable in SQL without brackets. */
const PLAIN = /^[\p{L}_][\p{L}\p{N}_]*$/u;
/** Only the reserved words that really occur as names in old databases; the full list has hundreds. */
const RESERVED = new Set(["DATE", "TIME", "NAME", "VALUE", "USER", "LEVEL", "TEXT", "NUMBER", "ORDER", "GROUP", "KEY", "INDEX", "TABLE", "POSITION", "YEAR", "MONTH", "DAY", "SECTION", "COUNT", "SUM"]);

export const isForbidden = (name: string): boolean => FORBIDDEN.test(name) || name.length > MAX_LENGTH || name.endsWith(" ");
export const needsBrackets = (name: string): boolean => !PLAIN.test(name) || RESERVED.has(name.toUpperCase());

function duplicates(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const name of names) {
    const key = name.toUpperCase();
    if (seen.has(key)) repeated.add(name);
    seen.add(key);
  }
  return [...repeated];
}

type Kind = "tables" | "columns";

function nameFindings(names: string[], table: string | undefined, kind: Kind): Finding[] {
  const where = table === undefined ? {} : { table };
  const forbidden = names.filter(isForbidden);
  const bracketed = names.filter((name) => !isForbidden(name) && needsBrackets(name));
  return [
    ...(forbidden.length > 0 ? [finding("names", "warning", `names.forbidden.${kind}`, { values: { names: quotedList(forbidden) }, ...where })] : []),
    ...(bracketed.length > 0 ? [finding("names", "info", `names.brackets.${kind}`, { values: { names: quotedList(bracketed) }, ...where })] : []),
  ];
}

function columnFindings({ name, columns }: TableReport): Finding[] {
  const doubled = duplicates(columns);
  return [
    ...(doubled.length > 0 ? [finding("names", "error", "names.duplicateColumn", { values: { names: quotedList(doubled) }, table: name })] : []),
    ...nameFindings(columns, name, "columns"),
  ];
}

function run({ tables }: CheckContext): CheckOutput {
  const tableNames = tables.map(({ name }) => name);
  const doubled = duplicates(tableNames);
  return {
    findings: [
      ...(doubled.length > 0
        ? [finding("names", "error", "names.duplicateTable", { values: { names: quotedList(doubled) } })]
        : []),
      ...nameFindings(tableNames, undefined, "tables"),
      ...tables.flatMap(columnFindings),
    ],
  };
}

export const namesCheck: Check = { id: "names", run };
