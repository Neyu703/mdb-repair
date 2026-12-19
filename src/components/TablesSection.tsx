import { useState } from "react";
import type { JSX } from "react";
import { SearchField, StatusPill } from "@neyu703/react-lib";
import type { Finding, TableReport } from "../core/report";
import { FindingList } from "./FindingList";
import { TABLE_STATUS, describeColumns, describeRows, findingsOf, plural, tableStatus } from "./format";
import { Toggle } from "./Toggle";
import styles from "./Report.module.scss";

type Row = { table: TableReport; findings: Finding[] };

function TableRow({ table, findings }: Row): JSX.Element {
  const status = TABLE_STATUS[tableStatus(table, findings)];
  return (
    <li className={styles.table}>
      <details>
        <summary>
          <span className={styles.tableName}>{table.name}</span>
          <span className={styles.tableRows}>{describeRows(table)}</span>
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
        </summary>
        <div className={styles.tableBody}>
          {table.error && <p className={styles.tableError}>{table.error}</p>}
          <p className={styles.columns}>{describeColumns(table)}</p>
          {findings.length > 0 && <FindingList findings={findings} label={`Befunde zu ${table.name}`} showTable={false} />}
        </div>
      </details>
    </li>
  );
}

/** Table list with a name search and a switch to show only tables with problems. */
export function TablesSection({ tables, findings }: { tables: TableReport[]; findings: Finding[] }): JSX.Element {
  const [query, setQuery] = useState("");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const needle = query.trim().toLowerCase();
  const rows: Row[] = tables
    .map((table) => ({ table, findings: findingsOf(findings, table.name) }))
    .filter(({ table }) => table.name.toLowerCase().includes(needle))
    .filter(({ table, findings: own }) => !onlyProblems || tableStatus(table, own) !== "ok");

  return (
    <section className={styles.section} aria-labelledby="tables-heading">
      <h3 id="tables-heading" className={styles.heading}>{plural(tables.length, "Tabelle", "Tabellen")}</h3>
      {tables.length === 0 ? (
        <p className={styles.note}>Die Datei enthält keine eigenen Tabellen, es gibt nichts zu retten.</p>
      ) : (
        <>
          <div className={styles.tableFilters}>
            <SearchField id="table-search" label="Tabelle suchen" value={query} onChange={setQuery} />
            <Toggle id="tables-only-problems" label="Nur Tabellen mit Problemen" checked={onlyProblems} onChange={setOnlyProblems} />
          </div>
          {rows.length > 0 ? (
            <ul className={styles.tables} aria-label="Tabellen">
              {rows.map((row) => <TableRow key={row.table.name} {...row} />)}
            </ul>
          ) : (
            <p className={styles.note}>Keine Tabelle passt zu Suche und Filter.</p>
          )}
        </>
      )}
    </section>
  );
}
