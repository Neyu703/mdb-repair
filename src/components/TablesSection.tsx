import { useState } from "react";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Button, SearchField, StatusPill } from "@neyu703/react-lib";
import type { ExportedTable, Finding, TableReport } from "../core/report";
import { renderMessage } from "../i18n/render";
import { FindingList } from "./FindingList";
import { TABLE_TONES, describeColumns, describeRows, findingsOf, number, tableStatus, tableStatusLabel } from "./format";
import { Toggle } from "./Toggle";
import type { FileSource } from "./useDiagnosis";
import { ALL_TABLES, useRowExport } from "./useRowExport";
import type { RowExportState } from "./useRowExport";
import styles from "./Report.module.scss";

type Row = { table: TableReport; findings: Finding[] };

/** What the last export left out; nothing to say when every row and column made it. */
function ExportNote({ tables }: { tables: ExportedTable[] }): JSX.Element {
  const { t } = useTranslation();
  const incomplete = tables.filter((table) => table.unreadable || table.dropped.length > 0 || table.rows < table.headerRows);
  if (incomplete.length === 0) return <p className={styles.note} role="status">{t("rescue.complete")}</p>;
  return (
    <ul className={styles.rescueNote} role="status">
      {incomplete.map(({ name, rows, headerRows, dropped, unreadable }) => (
        <li key={name}>
          {unreadable
            ? t("rescue.unreadable", { name })
            : [
                t("rescue.rows", { name, rows: number(rows), total: number(headerRows) }),
                dropped.length > 0 && t("rescue.dropped", { columns: dropped.join(", ") }),
              ]
                .filter(Boolean)
                .join(" ")}
        </li>
      ))}
    </ul>
  );
}

type Export = ReturnType<typeof useRowExport>;

function ExportResult({ state, target }: { state: RowExportState; target: string }): JSX.Element | null {
  const { t } = useTranslation();
  if (state.status === "idle" || state.status === "busy" || state.target !== target) return null;
  if (state.status === "failed") return <p className={styles.tableError} role="alert">{t("rescue.failed")}</p>;
  return <ExportNote tables={state.tables} />;
}

function ExportButton({ rows, target, tables, label }: { rows: Export; target: string; tables: string[]; label: string }): JSX.Element {
  const busy = rows.state.status === "busy";
  return (
    <Button
      size="small"
      loading={busy && rows.state.status === "busy" && rows.state.target === target}
      disabled={busy && rows.state.status === "busy" && rows.state.target !== target}
      onClick={() => rows.exportTables(target, tables)}
    >
      {label}
    </Button>
  );
}

function TableRow({ table, findings, rows }: Row & { rows: Export }): JSX.Element {
  const { t } = useTranslation();
  const status = tableStatus(table, findings);
  return (
    <li className={styles.table}>
      <details>
        <summary>
          <code className={styles.tableName}>{table.name}</code>
          <span className={styles.tableRows}>{describeRows(table)}</span>
          <StatusPill tone={TABLE_TONES[status]}>{tableStatusLabel(status)}</StatusPill>
        </summary>
        <div className={styles.tableBody}>
          {table.error && <p className={styles.tableError}>{renderMessage(table.error)}</p>}
          <p className={styles.columns}>{describeColumns(table)}</p>
          {findings.length > 0 && <FindingList findings={findings} label={t("tables.findingsOf", { name: table.name })} showTable={false} />}
          <div className={styles.rescue}>
            <ExportButton rows={rows} target={table.name} tables={[table.name]} label={t("rescue.table")} />
            <ExportResult state={rows.state} target={table.name} />
          </div>
        </div>
      </details>
    </li>
  );
}

/** Table list with a name search and a switch to show only tables with problems. */
export function TablesSection({
  tables,
  findings,
  source,
  createWorker,
}: {
  tables: TableReport[];
  findings: Finding[];
  source: () => FileSource | null;
  createWorker?: () => Worker;
}): JSX.Element {
  const { t } = useTranslation();
  const rescue = useRowExport(source, createWorker);
  const [query, setQuery] = useState("");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const needle = query.trim().toLowerCase();
  const rows: Row[] = tables
    .map((table) => ({ table, findings: findingsOf(findings, table.name) }))
    .filter(({ table }) => table.name.toLowerCase().includes(needle))
    .filter(({ table, findings: own }) => !onlyProblems || tableStatus(table, own) !== "ok");

  return (
    <section className={styles.section} aria-labelledby="tables-heading">
      <h3 id="tables-heading" className={styles.heading}>{t("tables.heading", { count: tables.length })}</h3>
      {tables.length === 0 ? (
        <p className={styles.note}>{t("tables.none")}</p>
      ) : (
        <>
          <div className={styles.rescue}>
            <ExportButton rows={rescue} target={ALL_TABLES} tables={tables.map(({ name }) => name)} label={t("rescue.all")} />
            <p className={styles.note}>{t("rescue.hint")}</p>
            <ExportResult state={rescue.state} target={ALL_TABLES} />
          </div>
          <div className={styles.tableFilters}>
            <SearchField id="table-search" label={t("tables.search")} value={query} onChange={setQuery} />
            <Toggle id="tables-only-problems" label={t("tables.onlyProblems")} checked={onlyProblems} onChange={setOnlyProblems} />
          </div>
          {rows.length > 0 ? (
            <ul className={styles.tables} aria-label={t("tables.list")}>
              {rows.map((row) => <TableRow key={row.table.name} {...row} rows={rescue} />)}
            </ul>
          ) : (
            <p className={styles.note}>{t("tables.noMatch")}</p>
          )}
        </>
      )}
    </section>
  );
}
