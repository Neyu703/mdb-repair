import type { Column } from "mdb-reader";
import type { Finding } from "../report";
import { describeError } from "../readErrors";
import { quoteList } from "../text";
import { finding } from "./types";
import type { Check, TableScan } from "./types";

/** Text sizes are bytes: at most 255 characters, two bytes each from Jet 4 on. */
const MAX_TEXT_BYTES = 510;

function brokenColumnFindings(scan: TableScan): Finding[] {
  const broken = scan.columns.flatMap(({ name }) => {
    const error = scan.columnError(name);
    return error === null ? [] : [{ name, error }];
  });
  if (broken.length === 0) {
    return [finding("columns", "info", "Keine einzelne Spalte schuld", "Jede Spalte lässt sich für sich lesen, nur zusammen nicht. Der Fehler liegt im Zeilenaufbau, nicht in einem einzelnen Wert.", { table: scan.name })];
  }
  if (broken.length === scan.columns.length) {
    // Not a column problem: the tables check already reports the broken pages as an error
    return [finding("columns", "info", "Alle Spalten betroffen", `Keine Spalte lässt sich für sich lesen, der Schaden liegt in den Datenseiten selbst und nicht in einzelnen Werten. ${describeError(broken[0].error)}`, { table: scan.name })];
  }
  return broken.map(({ name, error }) =>
    finding("columns", "error", "Spalte nicht lesbar", `Die übrigen Spalten der Tabelle sind lesbar, nur diese nicht. ${describeError(error)}`, { table: scan.name, column: name }),
  );
}

function typeFindings(table: string, columns: Column[]): Finding[] {
  const named = (type: Column["type"]): string[] => columns.filter((column) => column.type === type).map(({ name }) => name);
  const complex = named("complex");
  const ole = named("ole");
  return [
    ...(complex.length > 0
      ? [finding("columns", "info", "Anlage- oder mehrwertige Felder", `Spalten ${quoteList(complex)}: Ihren Inhalt prüft die Diagnose nicht. Auf dem Notfallweg kann das Reparaturskript sie nicht neu anlegen.`, { table })]
      : []),
    ...(ole.length > 0 ? [finding("columns", "info", "OLE-Objekte", `Spalten ${quoteList(ole)}: Eingebettete Objekte werden mitkopiert, aber nicht inhaltlich geprüft.`, { table })] : []),
  ];
}

function sizeFindings(table: string, columns: Column[]): Finding[] {
  return columns
    .filter(({ type, size }) => type === "text" && (size === 0 || size > MAX_TEXT_BYTES))
    .map(({ name, size }) =>
      finding("columns", "warning", "Spaltendefinition unplausibel", `Die Textspalte hat eine gespeicherte Länge von ${size} Byte, möglich sind 1 bis ${MAX_TEXT_BYTES}. Die Tabellendefinition ist vermutlich beschädigt.`, { table, column: name }),
    );
}

function runTable(scan: TableScan): Finding[] {
  const broken = scan.readError === null ? [] : brokenColumnFindings(scan);
  return [...broken, ...sizeFindings(scan.name, scan.columns), ...typeFindings(scan.name, scan.columns)];
}

export const columnsCheck: Check = { id: "columns", runTable };
