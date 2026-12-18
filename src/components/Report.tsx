import type { JSX } from "react";
import { StatusPill } from "@neyu703/react-lib";
import { totalLost } from "../core/report";
import type { Diagnosis, IncidentTable, LostObjects, TableReport } from "../core/report";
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
      <StatusPill tone={rescuable ? "ok" : "warn"} className={styles.verdictPill}>{rescuable ? "Rettbar" : "Beschädigt"}</StatusPill>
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
      <p>
        Lade das Skript im Bereich „Reparieren“ herunter und leg es neben die Datenbank. Neben dem Original entsteht eine Kopie mit dem Zusatz <code>_repariert</code>.
        Im Skript-Menü prüft „2 = nur prüfen“ zusätzlich Indizes und Abfragen und macht einen Probe-Compact, ohne eine reparierte Datei anzulegen.
      </p>
      <a href="#repair">Zum Bereich „Reparieren“</a>
    </div>
  );
}

export const KEEPS_EVERYTHING =
  "Das Skript repariert mit der Access-Engine, wie „Komprimieren und reparieren“. Dabei bleibt alles erhalten: Tabellen, Indizes, Feldeigenschaften, Abfragen, Beziehungen, Formulare, Berichte, Makros und VBA.";

// Only the compact path keeps these; the rebuild fallback carries everything else over
const FALLBACK_LOSSES: (keyof LostObjects)[] = ["forms", "reports", "macros", "modules"];

function describe(lost: LostObjects, keys: (keyof LostObjects)[]): string {
  return keys
    .filter((key) => lost[key] > 0)
    .map((key) => plural(lost[key], ...lostLabels[key]))
    .join(", ");
}

function Contents({ lost }: { lost: LostObjects | null }): JSX.Element {
  if (!lost) {
    return <p className={styles.note}>Das Objektverzeichnis ist nicht lesbar. Ob es Abfragen, Formulare oder VBA gibt, lässt sich nicht sagen.</p>;
  }
  if (totalLost(lost) === 0) {
    return <p className={styles.note}>Die Datei enthält keine Abfragen, Formulare, Berichte, Makros, VBA-Module oder Beziehungen.</p>;
  }
  return <p className={styles.note}>In der Datei: {describe(lost, Object.keys(lostLabels) as (keyof LostObjects)[])}.</p>;
}

function FallbackWarning({ lost }: { lost: LostObjects | null }): JSX.Element | null {
  const atRisk = lost ? describe(lost, FALLBACK_LOSSES) : "";
  if (!atRisk) return null;
  return (
    <div className={styles.lost}>
      <StatusPill tone="warn">Notfallweg</StatusPill>
      <p className={styles.note}>
        Scheitert die Access-Engine, baut das Skript Tabellen, Indizes, Feldeigenschaften, Beziehungen und Abfragen neu auf. Dann fehlen: {atRisk}.
      </p>
    </div>
  );
}

function LostSummary({ lost }: { lost: LostObjects | null }): JSX.Element {
  return (
    <>
      <p>{KEEPS_EVERYTHING}</p>
      <Contents lost={lost} />
      <FallbackWarning lost={lost} />
    </>
  );
}

function TableRow({ table }: { table: TableReport }): JSX.Element {
  return (
    <li className={styles.table}>
      <details>
        <summary>
          <code className={styles.tableName}>{table.name}</code>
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
