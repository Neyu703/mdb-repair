// Builds the download for the row export: one CSV file, or a ZIP with one CSV per table.
import { strToU8, zipSync } from "fflate";
import type { Reader } from "./checks/types";
import { rescueTable, toCsv } from "./csv";
import type { CsvDelimiter } from "./csv";
import type { ExportedTable, RowExport } from "./report";

const FORBIDDEN_IN_FILE_NAMES = /[<>:"/\\|?*\u0000-\u001F]/g;

const baseName = (fileName: string): string => fileName.replace(/\.[^.]+$/, "");
const safeName = (name: string): string => name.replace(FORBIDDEN_IN_FILE_NAMES, "_");

/** Tables whose names only differ in case or in forbidden characters must not overwrite each other. */
function uniqueName(name: string, taken: Set<string>): string {
  let candidate = safeName(name);
  for (let number = 2; taken.has(candidate.toLowerCase()); number++) candidate = `${safeName(name)}_${number}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

export function exportRows(reader: Reader, fileName: string, names: string[], delimiter: CsvDelimiter, zip: boolean): RowExport {
  const taken = new Set<string>();
  const tables: ExportedTable[] = [];
  const files: Record<string, Uint8Array> = {};
  for (const name of names) {
    const rescued = rescueTable(reader, name);
    if (!rescued) {
      tables.push({ name, rows: 0, headerRows: 0, dropped: [], unreadable: true });
      continue;
    }
    const { rows, headerRows, dropped } = rescued;
    tables.push({ name, rows: rows.length, headerRows, dropped, unreadable: false });
    files[`${uniqueName(name, taken)}.csv`] = strToU8(toCsv(rescued, delimiter));
  }
  const entries = Object.entries(files);
  if (entries.length === 0) return { download: null, tables };
  const download = zip
    ? { name: `${baseName(fileName)}_tables.zip`, data: zipSync(files), type: "application/zip" }
    : { name: `${baseName(fileName)}_${entries[0][0]}`, data: entries[0][1], type: "text/csv;charset=utf-8" };
  return { download, tables };
}
