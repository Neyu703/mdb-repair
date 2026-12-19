// Plain-text and JSON versions of a diagnosis for download or clipboard; pure, so they are easy to test.
import { sortFindings } from "../core/report";
import type { CheckOptions, Diagnosis, Finding } from "../core/report";
import type { FileInfo } from "../store/diagnosis";
import {
  SEVERITY_LABELS,
  VERDICT_LABELS,
  VERDICT_TEXTS,
  describeColumns,
  describeFacts,
  describeFile,
  describeLost,
  describeRows,
  findingsOf,
  locationOf,
  number,
  skippedChecks,
  tableStatus,
  TABLE_STATUS,
} from "./format";

export type ExportInput = { file: FileInfo; options: CheckOptions; report: Diagnosis };

function findingLines(finding: Finding): string[] {
  const location = locationOf(finding);
  return [
    `- [${SEVERITY_LABELS[finding.severity]}] ${finding.title}${location ? ` (${location})` : ""}`,
    `  ${finding.detail}`,
  ];
}

function objectsLine(report: Diagnosis): string[] {
  if (!report.checks.includes("objects")) return [];
  if (!report.lost) return ["Objekte: Objektverzeichnis nicht lesbar"];
  return [`Objekte: ${describeLost(report.lost) || "keine Abfragen, Formulare, Berichte, Makros, VBA-Module oder Beziehungen"}`];
}

/** German plain-text report, one fact per line, for support tickets and mails. */
export function reportText({ file, options, report }: ExportInput): string {
  const skipped = skippedChecks(report.checks);
  const findings = sortFindings(report.findings);
  return [
    `Prüfbericht für ${file.name}`,
    `Datei: ${describeFile(file)}`,
    ...describeFacts(report.file).map(([label, value]) => `${label}: ${value}`),
    `Zeilen je Tabelle: ${options.rowLimit === 0 ? "alle" : `höchstens ${number(options.rowLimit)}`}`,
    "",
    `Ergebnis: ${VERDICT_LABELS[report.verdict]}`,
    VERDICT_TEXTS[report.verdict],
    ...objectsLine(report),
    ...(skipped.length > 0 ? [`Nicht geprüft: ${skipped.join(", ")}`] : []),
    "",
    `Befunde (${number(findings.length)}):`,
    ...(findings.length > 0 ? findings.flatMap(findingLines) : ["- keine"]),
    "",
    `Tabellen (${number(report.tables.length)}):`,
    ...(report.tables.length > 0
      ? report.tables.flatMap((table) => {
          const own = findingsOf(findings, table.name);
          return [
            `- ${table.name}: ${describeRows(table)}, ${TABLE_STATUS[tableStatus(table, own)].label}`,
            `  ${describeColumns(table)}`,
            ...(table.error ? [`  Lesefehler: ${table.error}`] : []),
          ];
        })
      : ["- keine"]),
  ].join("\n") + "\n";
}

/** The full diagnosis as JSON, with the file and options it was made with. */
export function reportJson(input: ExportInput): string {
  return `${JSON.stringify(input, null, 2)}\n`;
}

/** "Kunden.mdb" → "Kunden_pruefbericht.txt" */
export function exportName(fileName: string, extension: "txt" | "json"): string {
  return `${fileName.replace(/\.[^.]+$/, "")}_pruefbericht.${extension}`;
}
