import type { Finding, TableReport } from "../report";
import { explainError } from "../readErrors";
import { formatNumber, plural } from "../text";
import { finding } from "./types";
import type { Check, TableScan } from "./types";

function errorFinding(scan: TableScan, title: string, message: string): Finding {
  const { text, damage } = explainError(message);
  const consequence = damage ? " Das Reparaturskript versucht die Tabelle trotzdem zu retten, kann hier aber abbrechen." : "";
  return finding("tables", damage ? "error" : "warning", title, `${text}${consequence} (Meldung: ${message})`, { table: scan.name });
}

function countFindings({ name, rows, headerRows }: TableScan): Finding[] {
  if (!rows || rows.length === headerRows) return [];
  if (rows.length < headerRows) {
    const missing = headerRows - rows.length;
    return [
      finding(
        "tables",
        "error",
        "Zeilen fehlen",
        `Laut Tabellenkopf hat die Tabelle ${plural(headerRows, "Zeile", "Zeilen")}, lesbar sind nur ${formatNumber(rows.length)}. ${plural(missing, "Zeile steckt", "Zeilen stecken")} auf beschädigten oder verlorenen Datenseiten.`,
        { table: name },
      ),
    ];
  }
  return [
    finding(
      "tables",
      "warning",
      "Zeilenzahl im Tabellenkopf veraltet",
      `Lesbar sind ${plural(rows.length, "Zeile", "Zeilen")}, der Tabellenkopf nennt nur ${formatNumber(headerRows)}. Access hat die Zählung nach einem Absturz nicht nachgeführt; „Komprimieren und reparieren“ korrigiert das.`,
      { table: name },
    ),
  ];
}

function runTable(scan: TableScan): Finding[] {
  if (scan.definitionError !== null) return [errorFinding(scan, "Tabellendefinition nicht lesbar", scan.definitionError)];
  if (scan.readError !== null) return [errorFinding(scan, "Tabelle nicht lesbar", scan.readError)];
  return countFindings(scan);
}

/**
 * Without the tables check the rows are not verified: readRows then repeats headerRows and only a broken
 * definition sets error, so the UI does not show unchecked tables as damaged.
 */
export function tableReport(scan: TableScan, checked: boolean): TableReport {
  const base = { name: scan.name, columns: scan.columns.map(({ name }) => name), headerRows: scan.headerRows };
  if (scan.definitionError !== null) return { ...base, readRows: 0, error: scan.definitionError };
  if (!checked) return { ...base, readRows: scan.headerRows, error: null };
  const readRows = scan.rows?.length ?? 0;
  const missing = scan.headerRows - readRows;
  return { ...base, readRows, error: scan.readError ?? (missing > 0 ? `${missing} Zeilen fehlen beim Lesen` : null) };
}

export const tablesCheck: Check = { id: "tables", runTable };
