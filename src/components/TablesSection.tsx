import { useState } from "react";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { SearchField, StatusPill } from "@neyu703/react-lib";
import type { Finding, TableReport } from "../core/report";
import { renderMessage } from "../i18n/render";
import { FindingList } from "./FindingList";
import { TABLE_TONES, describeColumns, describeRows, findingsOf, tableStatus, tableStatusLabel } from "./format";
import { Toggle } from "./Toggle";
import styles from "./Report.module.scss";

type Row = { table: TableReport; findings: Finding[] };

function TableRow({ table, findings }: Row): JSX.Element {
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
        </div>
      </details>
    </li>
  );
}

/** Table list with a name search and a switch to show only tables with problems. */
export function TablesSection({ tables, findings }: { tables: TableReport[]; findings: Finding[] }): JSX.Element {
  const { t } = useTranslation();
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
          <div className={styles.tableFilters}>
            <SearchField id="table-search" label={t("tables.search")} value={query} onChange={setQuery} />
            <Toggle id="tables-only-problems" label={t("tables.onlyProblems")} checked={onlyProblems} onChange={setOnlyProblems} />
          </div>
          {rows.length > 0 ? (
            <ul className={styles.tables} aria-label={t("tables.list")}>
              {rows.map((row) => <TableRow key={row.table.name} {...row} />)}
            </ul>
          ) : (
            <p className={styles.note}>{t("tables.noMatch")}</p>
          )}
        </>
      )}
    </section>
  );
}
