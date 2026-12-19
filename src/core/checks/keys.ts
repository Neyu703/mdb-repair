import type { Column, Value } from "mdb-reader";
import type { Finding } from "../report";
import { formatNumber, plural } from "../text";
import { finding } from "./types";
import type { Check, TableScan } from "./types";

const INTEGER_TYPES: readonly Column["type"][] = ["byte", "integer", "long", "bigint"];
const SAMPLES = 5;

type KeyKind = "auto" | "id";

/**
 * AutoNumber columns must be unique. Without index information, integer columns named ID, <Table>ID or <Table>_ID
 * count as primary keys too; other *_ID columns are usually foreign keys, where repeats and gaps are normal.
 */
export function keyKind(table: string, { name, type, autoLong, autoUUID }: Column): KeyKind | null {
  if (autoLong || autoUUID) return "auto";
  const upper = name.toUpperCase();
  const own = table.toUpperCase();
  const idName = upper === "ID" || upper === `${own}ID` || upper === `${own}_ID`;
  return idName && INTEGER_TYPES.includes(type) ? "id" : null;
}

type KeyStats = { nulls: number; duplicates: number; samples: string[] };

export function keyStats(values: readonly Value[]): KeyStats {
  const seen = new Set<Value>();
  const repeated = new Set<Value>();
  let nulls = 0;
  let duplicates = 0;
  for (const value of values) {
    if (value === null) {
      nulls++;
    } else if (seen.has(value)) {
      duplicates++;
      repeated.add(value);
    } else {
      seen.add(value);
    }
  }
  return { nulls, duplicates, samples: [...repeated].slice(0, SAMPLES).map(String) };
}

function duplicateFinding(table: string, column: string, kind: KeyKind, { duplicates, samples }: KeyStats): Finding {
  const where = `${plural(duplicates, "Zeile wiederholt", "Zeilen wiederholen")} einen schon vorhandenen Wert, zum Beispiel ${samples.join(", ")}.`;
  return kind === "auto"
    ? finding("keys", "error", "AutoWert doppelt", `${where} Ein AutoWert muss eindeutig sein; doppelte Werte sind ein typischer Grund für kaputte Indizes, und der Primärschlüssel lässt sich so nicht neu anlegen. Die doppelten Zeilen in Access suchen und bereinigen.`, { table, column })
    : finding("keys", "warning", "ID doppelt", `${where} Ist die Spalte der Primärschlüssel, scheitert sein Index daran. Die doppelten Zeilen in Access prüfen.`, { table, column });
}

function nullFinding(table: string, column: string, nulls: number): Finding {
  return finding("keys", "warning", "Leere Schlüsselwerte", `${formatNumber(nulls)}-mal ist der Schlüssel leer. Ein Primärschlüssel darf nicht leer sein, solche Zeilen lassen sich in Access kaum auswählen.`, { table, column });
}

function columnFindings(scan: TableScan, column: Column): Finding[] {
  const kind = keyKind(scan.name, column);
  const values = kind && scan.values(column.name);
  if (!kind || !values) return [];
  const stats = keyStats(values);
  return [
    ...(stats.duplicates > 0 ? [duplicateFinding(scan.name, column.name, kind, stats)] : []),
    ...(stats.nulls > 0 ? [nullFinding(scan.name, column.name, stats.nulls)] : []),
  ];
}

function runTable(scan: TableScan): Finding[] {
  return scan.columns.flatMap((column) => columnFindings(scan, column));
}

export const keysCheck: Check = { id: "keys", runTable };
