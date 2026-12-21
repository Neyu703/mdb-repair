import type { Finding, TableReport } from "../report";
import { quoteList } from "../text";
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

const FORBIDDEN_TEXT =
  "Access erlaubt in Namen weder . ! [ ] ` noch Steuerzeichen, kein Leerzeichen am Anfang und höchstens 64 Zeichen. Solche Namen entstehen durch Import oder Beschädigung; auf dem Notfallweg kann das Neuanlegen daran scheitern.";
const BRACKETS_TEXT = "Diese Namen enthalten Leer- oder Sonderzeichen oder sind reservierte Wörter. In SQL und VBA müssen sie in eckigen Klammern stehen, sonst melden Abfragen Syntaxfehler.";

function nameFindings(names: string[], table: string | undefined, kind: string): Finding[] {
  const where = table === undefined ? {} : { table };
  const forbidden = names.filter(isForbidden);
  const bracketed = names.filter((name) => !isForbidden(name) && needsBrackets(name));
  return [
    ...(forbidden.length > 0 ? [finding("names", "warning", `Unzulässige ${kind}`, `${quoteList(forbidden)}: ${FORBIDDEN_TEXT}`, where)] : []),
    ...(bracketed.length > 0 ? [finding("names", "info", `${kind} brauchen Klammern`, `${quoteList(bracketed)}: ${BRACKETS_TEXT}`, where)] : []),
  ];
}

function columnFindings({ name, columns }: TableReport): Finding[] {
  const doubled = duplicates(columns);
  return [
    ...(doubled.length > 0
      ? [finding("names", "error", "Spaltenname doppelt", `${quoteList(doubled)} kommt mehrfach vor (Groß- und Kleinschreibung zählt in Access nicht). Das ist in Access unmöglich, die Tabellendefinition ist beschädigt.`, { table: name })]
      : []),
    ...nameFindings(columns, name, "Spaltennamen"),
  ];
}

function run({ tables }: CheckContext): CheckOutput {
  const tableNames = tables.map(({ name }) => name);
  const doubled = duplicates(tableNames);
  return {
    findings: [
      ...(doubled.length > 0
        ? [finding("names", "error", "Tabellenname doppelt", `${quoteList(doubled)} kommt mehrfach vor (Groß- und Kleinschreibung zählt in Access nicht). Das ist in Access unmöglich, das Objektverzeichnis ist beschädigt.`)]
        : []),
      ...nameFindings(tableNames, undefined, "Tabellennamen"),
      ...tables.flatMap(columnFindings),
    ],
  };
}

export const namesCheck: Check = { id: "names", run };
