// Wording shared by the report on screen and the exported text; everything is rendered in the current language.
import type { ComponentProps } from "react";
import type { StatusPill } from "@neyu703/react-lib";
import { CHECK_IDS } from "../core/report";
import type { CheckId, Diagnosis, FileFacts, Finding, LostObjects, Severity, TableReport } from "../core/report";
import { message, messageList } from "../core/message";
import type { MessageKey } from "../core/message";
import { i18n } from "../i18n";
import { renderList, renderMessage } from "../i18n/render";
import type { FileInfo } from "../store/diagnosis";

export type StatusTone = ComponentProps<typeof StatusPill>["tone"];

export const number = (value: number): string => value.toLocaleString(i18n.language);

export function megabytes(size: number): string {
  return i18n.t("format.megabytes", { value: size / 1024 / 1024 });
}

const formatDateTime = (date: Date): string => date.toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });

export function describeFile({ size, modified }: FileInfo): string {
  return i18n.t("file.summary", { size: megabytes(size), date: formatDateTime(new Date(modified)) });
}

export const SEVERITY_TONES: Record<Severity, StatusTone> = { error: "fail", warning: "warn", info: "neutral" };
export const severityLabel = (severity: Severity): string => i18n.t(`severity.${severity}`);

export const VERDICT_TONES: Record<Diagnosis["verdict"], StatusTone> = { rescuable: "ok", damaged: "warn", unchecked: "neutral" };
export const verdictLabel = (verdict: Diagnosis["verdict"]): string => i18n.t(`verdict.${verdict}.label`);
export const verdictText = (verdict: Diagnosis["verdict"]): string => i18n.t(`verdict.${verdict}.text`);

export const checkLabel = (check: CheckId): string => i18n.t(`check.${check}.label`);
export const checkDescription = (check: CheckId): string => i18n.t(`check.${check}.description`);

/** "Table ARCHIV, column TEXT"; empty when the finding concerns the whole file. */
export function locationOf({ table, column }: Pick<Finding, "table" | "column">): string {
  return [table && i18n.t("location.table", { name: table }), column && i18n.t("location.column", { name: column })].filter(Boolean).join(", ");
}

/** Header dates come as ISO strings; anything else is shown as it is. */
function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateTime(date);
}

/** Label/value pairs for the file header facts, in display order. */
export function describeFacts(facts: FileFacts): [string, string][] {
  const unknown = i18n.t("facts.unknown");
  return [
    [i18n.t("facts.format"), facts.format ?? unknown],
    [i18n.t("facts.size"), i18n.t("facts.sizeValue", { size: megabytes(facts.size), bytes: facts.size })],
    [i18n.t("facts.pageSize"), facts.pageSize === null ? unknown : i18n.t("facts.bytes", { count: facts.pageSize })],
    [i18n.t("facts.created"), facts.creationDate === null ? unknown : formatDate(facts.creationDate)],
    [i18n.t("facts.password"), i18n.t(facts.hasPassword ? "facts.passwordSet" : "facts.passwordNone")],
  ];
}

export const LOST_KEYS: Record<keyof LostObjects, MessageKey> = {
  queries: "units.queries",
  forms: "units.forms",
  reports: "units.reports",
  macros: "units.macros",
  modules: "units.modules",
  relationships: "units.relationships",
};

/** Lists the object kinds among keys that occur at all, e.g. "2 queries, 1 form". */
export function describeLost(lost: LostObjects, keys = Object.keys(LOST_KEYS) as (keyof LostObjects)[]): string {
  return renderList(messageList(keys.filter((key) => lost[key] > 0).map((key) => message(LOST_KEYS[key], { count: lost[key] }))));
}

/** Labels of the checks that did not run, in the order of CHECK_IDS. */
export function skippedChecks(ran: CheckId[]): string[] {
  return CHECK_IDS.filter((id) => !ran.includes(id)).map(checkLabel);
}

export function describeRows(table: TableReport): string {
  const rows = (count: number): string => renderMessage(message("units.rows", { count }));
  return table.error ? i18n.t("table.partialRows", { read: number(table.readRows), total: rows(table.headerRows) }) : rows(table.readRows);
}

export function describeColumns(table: TableReport): string {
  return table.columns.length > 0
    ? i18n.t("table.columnList", { count: table.columns.length, names: table.columns.join(", ") })
    : i18n.t("table.columnsUnreadable");
}

export const findingsOf = (findings: Finding[], table: string): Finding[] => findings.filter((finding) => finding.table === table);

export type TableStatus = "ok" | "warning" | "error";

/** A read error or an error finding makes a table faulty; warnings only mark it. */
export function tableStatus(table: TableReport, findings: Finding[]): TableStatus {
  if (table.error || findings.some(({ severity }) => severity === "error")) return "error";
  return findings.some(({ severity }) => severity === "warning") ? "warning" : "ok";
}

export const TABLE_TONES: Record<TableStatus, StatusTone> = { ok: "ok", warning: "warn", error: "fail" };
export const tableStatusLabel = (status: TableStatus): string => i18n.t(`table.status.${status}`);
