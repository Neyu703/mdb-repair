import type { JSX } from "react";
import { StatusPill } from "@neyu703/react-lib";
import { totalLost } from "../core/report";
import type { Diagnosis, IncidentTable, LostObjects, TableReport } from "../core/report";
import { DownloadButton } from "./DownloadButton";
import styles from "./Report.module.scss";

const number = (value: number): string => value.toLocaleString("de-DE");
const plural = (count: number, one: string, many: string): string => `${number(count)} ${count === 1 ? one : many}`;

const lostLabels: Record<keyof LostObjects, [string, string]> = {
  queries: ["Abfrage", "Abfragen"],
  forms: ["Formular", "Formulare"],
  reports: ["Bericht", "Berichte"],
  macros: ["Makro", "Makros"],
  modules: ["VBA-Modul", "VBA-Module"],
  relationships: ["Beziehung", "Beziehungen"],
};

// Known case of the incident program: Access reports "Id ist in dieser Tabelle kein Index" for STOERUNG.
// The browser cannot read indexes, so this only says what the script does about it.
const incidentNotes: Record<IncidentTable, string | null> = {
  absent: null,
  "with-id": "Tabelle STOERUNG erkannt: Meldet Access „Id ist in dieser Tabelle kein Index“, legt das Skript diesen Index auf der Spalte ID neu an.",
  "without-id": "Tabelle STOERUNG erkannt, aber ohne Spalte ID: Den Index Id, den das Störungsprogramm erwartet, kann das Skript nicht anlegen.",
};

function Verdict({ report }: { report: Diagnosis }): JSX.Element {
  const rescuable = report.verdict === "rescuable";
  return (
    <div className={styles.verdict}>
      <StatusPill tone={rescuable ? "ok" : "warn"}>{rescuable ? "Rettbar" : "Beschädigt"}</StatusPill>
      <p>
        {rescuable
          ? "Alle Tabellen ließen sich vollständig lesen. Das Reparaturskript kann sie in eine neue Datei retten, die Access wieder öffnet."
          : "Nicht alle Daten ließen sich lesen. Das Reparaturskript versucht es trotzdem, kann bei diesen Tabellen aber abbrechen. Vorher eine Sicherungskopie suchen."}
      </p>
    </div>
  );
}

function NextStep(): JSX.Element {
  return (
    <div className={styles.nextStep}>
      <strong>So reparierst du die Datei</strong>
      <p>Skript herunterladen, neben die Datenbank legen und doppelklicken. Neben dem Original entsteht eine Kopie mit dem Zusatz <code>_repariert</code>.</p>
      <DownloadButton />
    </div>
  );
}

function LostSummary({ lost }: { lost: LostObjects | null }): JSX.Element {
  if (!lost) {
    return <p className={styles.note}>Das Objektverzeichnis ist nicht lesbar. Ob es Abfragen, Formulare oder VBA gibt, lässt sich nicht sagen.</p>;
  }
  if (totalLost(lost) === 0) {
    return <p className={styles.note}>Keine Abfragen, Formulare, Berichte, Makros, VBA-Module oder Beziehungen: Bei der Reparatur geht nichts verloren.</p>;
  }
  const items = (Object.keys(lostLabels) as (keyof LostObjects)[])
    .filter((key) => lost[key] > 0)
    .map((key) => plural(lost[key], ...lostLabels[key]));
  return (
    <div className={styles.lost}>
      <StatusPill tone="warn">Geht verloren</StatusPill>
      <p>Das Skript übernimmt nur Tabellen und Indizes. Nicht übernommen werden: {items.join(", ")}.</p>
    </div>
  );
}

function TableRow({ table }: { table: TableReport }): JSX.Element {
  return (
    <li className={styles.table}>
      <details>
        <summary>
          <span className={styles.tableName}>{table.name}</span>
          <span className={styles.tableRows}>
            {table.error ? `${number(table.readRows)} von ${plural(table.headerRows, "Zeile", "Zeilen")}` : plural(table.readRows, "Zeile", "Zeilen")}
          </span>
          <StatusPill tone={table.error ? "fail" : "ok"}>{table.error ? "Fehler" : "OK"}</StatusPill>
        </summary>
        {table.error && <p className={styles.tableError}>{table.error}</p>}
        <p className={styles.columns}>{table.columns.length > 0 ? `${plural(table.columns.length, "Spalte", "Spalten")}: ${table.columns.join(", ")}` : "Spalten nicht lesbar"}</p>
      </details>
    </li>
  );
}

export function Report({ report }: { report: Diagnosis }): JSX.Element {
  const incidentNote = incidentNotes[report.incidentTable];
  return (
    <div className={styles.report}>
      <Verdict report={report} />
      <LostSummary lost={report.lost} />
      {incidentNote && <p className={styles.note}>{incidentNote}</p>}
      {report.tables.length > 0 && <NextStep />}
      <h3 className={styles.tablesHeading}>{plural(report.tables.length, "Tabelle", "Tabellen")}</h3>
      {report.tables.length > 0 ? (
        <ul className={styles.tables}>
          {report.tables.map((table) => <TableRow key={table.name} table={table} />)}
        </ul>
      ) : (
        <p className={styles.note}>Die Datei enthält keine eigenen Tabellen, es gibt nichts zu retten.</p>
      )}
    </div>
  );
}
