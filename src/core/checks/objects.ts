import type { Finding, LostObjects } from "../report";
import { describeError } from "../readErrors";
import { errorText, plural, quoteList } from "../text";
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
  const from = sources.length > 0 ? ` Sie stammen aus ${quoteList(sources, 3)}.` : "";
  return [
    ...(linked.length > 0
      ? [finding("objects", "warning", "Verknüpfte Tabellen", `${plural(linked.length, "Tabelle liegt", "Tabellen liegen")} nicht in dieser Datei: ${quoteList(names(linked))}.${from} Ihre Daten prüft und repariert dieses Werkzeug nicht, die verknüpfte Datei gesondert prüfen.`)]
      : []),
    ...(odbc.length > 0
      ? [finding("objects", "warning", "ODBC-verknüpfte Tabellen", `${plural(odbc.length, "Tabelle liegt", "Tabellen liegen")} auf einem Datenbankserver: ${quoteList(names(odbc))}. Ihre Daten liegen nicht in dieser Datei und werden hier weder geprüft noch repariert.`)]
      : []),
  ];
}

function leftoverFindings(catalog: CatalogRow[]): Finding[] {
  const leftovers = catalog.filter(({ Name, Type }) => Type === TABLE && Name.toUpperCase().startsWith("~TMP"));
  if (leftovers.length === 0) return [];
  return [finding("objects", "info", "Reste abgebrochener Vorgänge", `${quoteList(names(leftovers))}: Access legt solche Tabellen beim Bearbeiten an und räumt sie beim Komprimieren weg. Bleiben sie stehen, wurde Access zuvor nicht sauber beendet.`)];
}

function fallbackFinding(lost: LostObjects): Finding[] {
  const parts: [number, string, string][] = [
    [lost.forms, "Formular", "Formulare"],
    [lost.reports, "Bericht", "Berichte"],
    [lost.macros, "Makro", "Makros"],
    [lost.modules, "VBA-Modul", "VBA-Module"],
  ];
  const atRisk = parts.filter(([count]) => count > 0).map(([count, one, many]) => plural(count, one, many));
  if (atRisk.length === 0) return [];
  return [finding("objects", "info", "Nur der Hauptweg behält alles", `Scheitert die Access-Engine und das Skript nimmt den Notfallweg, fehlen danach: ${atRisk.join(", ")}.`)];
}

function run({ reader }: CheckContext): CheckOutput {
  try {
    const catalog = readCatalog(reader);
    const lost = countLost(reader, catalog);
    return { lost, findings: [...linkFindings(catalog), ...leftoverFindings(catalog), ...fallbackFinding(lost)] };
  } catch (error) {
    return {
      lost: null,
      findings: [
        finding("objects", "warning", "Objektverzeichnis nicht lesbar", `Ob es Abfragen, Formulare, VBA, Beziehungen oder verknüpfte Tabellen gibt, lässt sich nicht sagen. Auf dem Notfallweg kann das Reparaturskript deshalb Objekte verlieren. ${describeError(errorText(error))}`),
      ],
    };
  }
}

export const objectsCheck: Check = { id: "objects", run };
