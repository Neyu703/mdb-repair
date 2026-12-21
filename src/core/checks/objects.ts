import type { Finding, LostObjects } from "../report";
import type { MessageKey } from "../message";
import { describeError } from "../readErrors";
import { message, messageList, quotedList } from "../message";
import { errorText } from "../text";
import { finding } from "./types";
import type { Check, CheckContext, CheckOutput, Reader } from "./types";

// Object types in MSysObjects (Access internals, stable since Jet 3)
const TABLE = 1;
const ODBC_LINK = 4;
const QUERY = 5;
const LINK = 6;
const FORM = -32768;
const REPORT = -32764;
const MACRO = -32766;
const MODULE = -32761;

export type CatalogRow = { Name: string; Type: number; Database?: string | null };

function readCatalog(reader: Reader): CatalogRow[] {
  return reader.getTable("MSysObjects").getData<CatalogRow>({ columns: ["Name", "Type", "Database"] });
}

function countRelationships(reader: Reader): number {
  if (!reader.getTableNames({ normalTables: false, systemTables: true }).includes("MSysRelationships")) return 0;
  const rows = reader.getTable("MSysRelationships").getData<{ szRelationship: string }>({ columns: ["szRelationship"] });
  // One row per column pair, so count the relationship names
  return new Set(rows.map(({ szRelationship }) => szRelationship).filter((name) => !name.startsWith("MSys"))).size;
}

export function countLost(reader: Reader, catalog: CatalogRow[]): LostObjects {
  // "~sq_…" are hidden queries behind forms and reports; they disappear together with them
  const visible = catalog.filter(({ Name }) => !Name.startsWith("~"));
  const count = (type: number): number => visible.filter(({ Type }) => Type === type).length;
  return {
    queries: count(QUERY),
    forms: count(FORM),
    reports: count(REPORT),
    macros: count(MACRO),
    modules: count(MODULE),
    relationships: countRelationships(reader),
  };
}

const names = (rows: CatalogRow[]): string[] => rows.map(({ Name }) => Name);

function linkFindings(catalog: CatalogRow[]): Finding[] {
  const linked = catalog.filter(({ Type }) => Type === LINK);
  const odbc = catalog.filter(({ Type }) => Type === ODBC_LINK);
  const sources = [...new Set(linked.map(({ Database }) => Database).filter((path): path is string => Boolean(path)))];
  const from = sources.length > 0 ? message("objects.linkedFrom", { sources: quotedList(sources, 3) }) : "";
  return [
    ...(linked.length > 0
      ? [finding("objects", "warning", "objects.linked", { values: { located: message("objects.notInFile", { count: linked.length }), names: quotedList(names(linked)), from } })]
      : []),
    ...(odbc.length > 0
      ? [finding("objects", "warning", "objects.odbc", { values: { located: message("objects.onServer", { count: odbc.length }), names: quotedList(names(odbc)) } })]
      : []),
  ];
}

function leftoverFindings(catalog: CatalogRow[]): Finding[] {
  const leftovers = catalog.filter(({ Name, Type }) => Type === TABLE && Name.toUpperCase().startsWith("~TMP"));
  if (leftovers.length === 0) return [];
  return [finding("objects", "info", "objects.leftovers", { values: { names: quotedList(names(leftovers)) } })];
}

function fallbackFinding(lost: LostObjects): Finding[] {
  const parts: [number, MessageKey][] = [
    [lost.forms, "units.forms"],
    [lost.reports, "units.reports"],
    [lost.macros, "units.macros"],
    [lost.modules, "units.modules"],
  ];
  const atRisk = parts.filter(([count]) => count > 0).map(([count, key]) => message(key, { count }));
  if (atRisk.length === 0) return [];
  return [finding("objects", "info", "objects.fallback", { values: { atRisk: messageList(atRisk) } })];
}

function run({ reader }: CheckContext): CheckOutput {
  try {
    const catalog = readCatalog(reader);
    const lost = countLost(reader, catalog);
    return { lost, findings: [...linkFindings(catalog), ...leftoverFindings(catalog), ...fallbackFinding(lost)] };
  } catch (error) {
    return {
      lost: null,
      findings: [finding("objects", "warning", "objects.catalogUnreadable", { values: { described: describeError(errorText(error)) } })],
    };
  }
}

export const objectsCheck: Check = { id: "objects", run };
