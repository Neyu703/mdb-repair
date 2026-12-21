import type { JSX } from "react";
import { StatusPill } from "@neyu703/react-lib";
import { totalLost } from "../core/report";
import type { Diagnosis, IncidentTable, LostObjects } from "../core/report";
import { ExportBar } from "./ExportBar";
import type { ExportInput } from "./exportReport";
import { FileFactsList } from "./FileFactsList";
import { FindingsSection } from "./FindingsSection";
import { TablesSection } from "./TablesSection";
import { VERDICT_LABELS, VERDICT_TEXTS, describeLost } from "./format";
import styles from "./Report.module.scss";

// Known case of the incident program: Access reports "Id ist in dieser Tabelle kein Index" for STOERUNG.
// The browser cannot read indexes, so this only says what the script does about it.
const incidentNotes: Record<IncidentTable, string | null> = {
  absent: null,
  "with-id": "Tabelle STOERUNG erkannt: Meldet Access „Id ist in dieser Tabelle kein Index“, legt das Skript diesen Index auf der Spalte ID neu an.",
  "without-id": "Tabelle STOERUNG erkannt, aber ohne Spalte ID: Den Index Id, den das Störungsprogramm erwartet, kann das Skript nicht anlegen.",
};

/** The incident check usually explains STOERUNG in its own findings; this note only fills in when it did not. */
function incidentNote(report: Diagnosis): string | null {
  if (!report.checks.includes("incident") || report.findings.some(({ check }) => check === "incident")) return null;
  return incidentNotes[report.incidentTable];
}

function Verdict({ report }: { report: Diagnosis }): JSX.Element {
  return (
    <div className={styles.verdict}>
      <StatusPill tone={report.verdict === "rescuable" ? "ok" : "warn"} className={styles.verdictPill}>{VERDICT_LABELS[report.verdict]}</StatusPill>
      <p>{VERDICT_TEXTS[report.verdict]}</p>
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

function Contents({ lost }: { lost: LostObjects | null }): JSX.Element {
  if (!lost) {
    return <p className={styles.note}>Das Objektverzeichnis ist nicht lesbar. Ob es Abfragen, Formulare oder VBA gibt, lässt sich nicht sagen.</p>;
  }
  if (totalLost(lost) === 0) {
    return <p className={styles.note}>Die Datei enthält keine Abfragen, Formulare, Berichte, Makros, VBA-Module oder Beziehungen.</p>;
  }
  return <p className={styles.note}>In der Datei: {describeLost(lost)}.</p>;
}

function FallbackWarning({ lost }: { lost: LostObjects | null }): JSX.Element | null {
  const atRisk = lost ? describeLost(lost, FALLBACK_LOSSES) : "";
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

/** Without the objects check nothing is known about the catalog, so only the general promise is shown. */
function LostSummary({ report }: { report: Diagnosis }): JSX.Element {
  const checked = report.checks.includes("objects");
  return (
    <>
      <p>{KEEPS_EVERYTHING}</p>
      {checked && <Contents lost={report.lost} />}
      {checked && <FallbackWarning lost={report.lost} />}
    </>
  );
}

export function Report({ file, options, report }: ExportInput): JSX.Element {
  const note = incidentNote(report);
  return (
    <div className={styles.report}>
      <Verdict report={report} />
      <FileFactsList facts={report.file} />
      <LostSummary report={report} />
      {note && <p className={styles.note}>{note}</p>}
      {report.tables.length > 0 && <NextStep />}
      <FindingsSection findings={report.findings} checks={report.checks} />
      <TablesSection tables={report.tables} findings={report.findings} />
      <ExportBar file={file} options={options} report={report} />
    </div>
  );
}
