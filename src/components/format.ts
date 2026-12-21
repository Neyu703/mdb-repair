// German wording shared by the report on screen and the exported text.
import type { ComponentProps } from "react";
import type { StatusPill } from "@neyu703/react-lib";
import { CHECK_IDS, CHECK_INFO } from "../core/report";
import type { CheckId, Diagnosis, FileFacts, Finding, LostObjects, Severity, TableReport } from "../core/report";
import type { FileInfo } from "../store/diagnosis";

export type StatusTone = ComponentProps<typeof StatusPill>["tone"];

export const number = (value: number): string => value.toLocaleString("de-DE");
export const plural = (count: number, one: string, many: string): string => `${number(count)} ${count === 1 ? one : many}`;

export function megabytes(size: number): string {
  return `${(size / 1024 / 1024).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

export function describeFile({ size, modified }: FileInfo): string {
  const date = new Date(modified).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
  return `${megabytes(size)} · geändert ${date}`;
}

export const SEVERITY_LABELS: Record<Severity, string> = { error: "Fehler", warning: "Warnung", info: "Hinweis" };
export const SEVERITY_TONES: Record<Severity, StatusTone> = { error: "fail", warning: "warn", info: "neutral" };

export const VERDICT_LABELS: Record<Diagnosis["verdict"], string> = { rescuable: "Rettbar", damaged: "Beschädigt", unchecked: "Nicht geprüft" };
export const VERDICT_TONES: Record<Diagnosis["verdict"], StatusTone> = { rescuable: "ok", damaged: "warn", unchecked: "neutral" };
export const VERDICT_TEXTS: Record<Diagnosis["verdict"], string> = {
  rescuable: "Die Prüfung fand keine Fehler. Das Reparaturskript kann die Daten in eine neue Datei retten, die Access wieder öffnet.",
  unchecked:
    "Ohne die Tabellenprüfung wurden die Zeilen nicht gelesen. Ob sich die Daten retten lassen, sagt dieser Bericht nicht. Die Tabellenprüfung einschalten und erneut prüfen.",
  damaged:
    "Die Prüfung fand Fehler. Das Reparaturskript versucht es trotzdem, kann bei den betroffenen Tabellen aber abbrechen. Vorher eine Sicherungskopie suchen.",
};

/** "Tabelle ARCHIV, Spalte TEXT"; empty when the finding concerns the whole file. */
export function locationOf({ table, column }: Pick<Finding, "table" | "column">): string {
  return [table && `Tabelle ${table}`, column && `Spalte ${column}`].filter(Boolean).join(", ");
}

/** Header dates come as ISO strings; anything else is shown as it is. */
function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
}

/** Label/value pairs for the file header facts, in display order. */
export function describeFacts(facts: FileFacts): [string, string][] {
  return [
    ["Format", facts.format ?? "unbekannt"],
    ["Größe", `${megabytes(facts.size)} (${number(facts.size)} Byte)`],
    ["Seitengröße", facts.pageSize === null ? "unbekannt" : `${number(facts.pageSize)} Byte`],
    ["Erstellt", facts.creationDate === null ? "unbekannt" : formatDate(facts.creationDate)],
    ["Kennwort", facts.hasPassword ? "gesetzt" : "keins"],
  ];
}

export const LOST_LABELS: Record<keyof LostObjects, [string, string]> = {
  queries: ["Abfrage", "Abfragen"],
  forms: ["Formular", "Formulare"],
  reports: ["Bericht", "Berichte"],
  macros: ["Makro", "Makros"],
  modules: ["VBA-Modul", "VBA-Module"],
  relationships: ["Beziehung", "Beziehungen"],
};

/** Lists the object kinds among keys that occur at all, e.g. "2 Abfragen, 1 Formular". */
export function describeLost(lost: LostObjects, keys = Object.keys(LOST_LABELS) as (keyof LostObjects)[]): string {
  return keys
    .filter((key) => lost[key] > 0)
    .map((key) => plural(lost[key], ...LOST_LABELS[key]))
    .join(", ");
}

/** Labels of the checks that did not run, in the order of CHECK_IDS. */
export function skippedChecks(ran: CheckId[]): string[] {
  return CHECK_IDS.filter((id) => !ran.includes(id)).map((id) => CHECK_INFO[id].label);
}

export function describeRows(table: TableReport): string {
  return table.error ? `${number(table.readRows)} von ${plural(table.headerRows, "Zeile", "Zeilen")}` : plural(table.readRows, "Zeile", "Zeilen");
}

export function describeColumns(table: TableReport): string {
  return table.columns.length > 0 ? `${plural(table.columns.length, "Spalte", "Spalten")}: ${table.columns.join(", ")}` : "Spalten nicht lesbar";
}

export const findingsOf = (findings: Finding[], table: string): Finding[] => findings.filter((finding) => finding.table === table);

export type TableStatus = "ok" | "warning" | "error";

/** A read error or an error finding makes a table faulty; warnings only mark it. */
export function tableStatus(table: TableReport, findings: Finding[]): TableStatus {
  if (table.error || findings.some(({ severity }) => severity === "error")) return "error";
  return findings.some(({ severity }) => severity === "warning") ? "warning" : "ok";
}

export const TABLE_STATUS: Record<TableStatus, { label: string; tone: StatusTone }> = {
  ok: { label: "OK", tone: "ok" },
  warning: { label: "Warnung", tone: "warn" },
  error: { label: "Fehler", tone: "fail" },
};
