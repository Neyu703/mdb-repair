// Plain-text and JSON versions of a diagnosis for download or clipboard, in the language currently chosen; pure, so they are easy to test.
import { sortFindings } from "../core/report";
import type { CheckOptions, Diagnosis, Finding } from "../core/report";
import { i18n } from "../i18n";
import { renderMessage } from "../i18n/render";
import type { FileInfo } from "../store/diagnosis";
import {
  describeColumns,
  describeFacts,
  describeFile,
  describeLost,
  describeRows,
  findingsOf,
  locationOf,
  number,
  severityLabel,
  skippedChecks,
  tableStatus,
  tableStatusLabel,
  verdictLabel,
  verdictText,
} from "./format";

export type ExportInput = { file: FileInfo; options: CheckOptions; report: Diagnosis };

function findingLines(finding: Finding): string[] {
  const location = locationOf(finding);
  return [
    `- [${severityLabel(finding.severity)}] ${renderMessage(finding.title)}${location ? ` (${location})` : ""}`,
    `  ${renderMessage(finding.detail)}`,
  ];
}

function objectsLine(report: Diagnosis): string[] {
  if (!report.checks.includes("objects")) return [];
  const contents = report.lost ? describeLost(report.lost) || i18n.t("export.noObjects") : i18n.t("export.catalogUnreadable");
  return [i18n.t("export.objects", { contents })];
}

/** Plain-text report in the current language, one fact per line, for support tickets and mails. */
export function reportText({ file, options, report }: ExportInput): string {
  const skipped = skippedChecks(report.checks);
  const findings = sortFindings(report.findings);
  return [
    i18n.t("export.title", { name: file.name }),
    i18n.t("export.file", { description: describeFile(file) }),
    ...describeFacts(report.file).map(([label, value]) => `${label}: ${value}`),
    i18n.t("export.rowLimit", { limit: options.rowLimit === 0 ? i18n.t("export.allRows") : i18n.t("export.atMostRows", { count: number(options.rowLimit) }) }),
    "",
    i18n.t("export.result", { verdict: verdictLabel(report.verdict) }),
    verdictText(report.verdict),
    ...objectsLine(report),
    ...(skipped.length > 0 ? [i18n.t("export.notChecked", { checks: skipped.join(", ") })] : []),
    "",
    i18n.t("export.findings", { count: number(findings.length) }),
    ...(findings.length > 0 ? findings.flatMap(findingLines) : [i18n.t("export.none")]),
    "",
    i18n.t("export.tables", { count: number(report.tables.length) }),
    ...(report.tables.length > 0
      ? report.tables.flatMap((table) => {
          const own = findingsOf(findings, table.name);
          return [
            `- ${table.name}: ${describeRows(table)}, ${tableStatusLabel(tableStatus(table, own))}`,
            `  ${describeColumns(table)}`,
            ...(table.error ? [`  ${i18n.t("export.readError", { text: renderMessage(table.error) })}`] : []),
          ];
        })
      : [i18n.t("export.none")]),
  ].join("\n") + "\n";
}

/** A finding for the JSON export: the message keys stay machine-readable, the rendered texts make the file readable. */
function exportedFinding(finding: Finding): Finding & { titleText: string; detailText: string } {
  return { ...finding, titleText: renderMessage(finding.title), detailText: renderMessage(finding.detail) };
}

/** The full diagnosis as JSON, with the file and options it was made with, the language and the rendered texts next to the message keys. */
export function reportJson({ file, options, report }: ExportInput): string {
  const exported = {
    language: i18n.language,
    file,
    options,
    report: {
      ...report,
      findings: report.findings.map(exportedFinding),
      tables: report.tables.map((table) => ({ ...table, errorText: table.error ? renderMessage(table.error) : null })),
    },
  };
  return `${JSON.stringify(exported, null, 2)}\n`;
}

/** "Customers.mdb" → "Customers_check-report.txt" */
export function exportName(fileName: string, extension: "txt" | "json"): string {
  return `${fileName.replace(/\.[^.]+$/, "")}_check-report.${extension}`;
}
