import type { JSX } from "react";
import { Trans, useTranslation } from "react-i18next";
import { StatusPill } from "@neyu703/react-lib";
import { totalLost } from "../core/report";
import type { Diagnosis, IncidentTable, LostObjects } from "../core/report";
import { ExportBar } from "./ExportBar";
import type { ExportInput } from "./exportReport";
import { FileFactsList } from "./FileFactsList";
import { FindingsSection } from "./FindingsSection";
import { TablesSection } from "./TablesSection";
import type { FileSource } from "./useDiagnosis";
import { VERDICT_TONES, describeLost, verdictLabel, verdictText } from "./format";
import styles from "./Report.module.scss";

type IncidentNoteKey = "report.incident.withId" | "report.incident.withoutId";

// Known case of the incident program: Access reports "'Id' is not an index in this table" for STOERUNG.
// The browser cannot read indexes, so this only says what the script does about it.
const INCIDENT_NOTES: Record<IncidentTable, IncidentNoteKey | null> = {
  absent: null,
  "with-id": "report.incident.withId",
  "without-id": "report.incident.withoutId",
};

/** The incident check usually explains STOERUNG in its own findings; this note only fills in when it did not. */
function incidentNote(report: Diagnosis): IncidentNoteKey | null {
  if (!report.checks.includes("incident") || report.findings.some(({ check }) => check === "incident")) return null;
  return INCIDENT_NOTES[report.incidentTable];
}

function Verdict({ report }: { report: Diagnosis }): JSX.Element {
  return (
    <div className={styles.verdict}>
      <StatusPill tone={VERDICT_TONES[report.verdict]} className={styles.verdictPill}>{verdictLabel(report.verdict)}</StatusPill>
      <p>{verdictText(report.verdict)}</p>
    </div>
  );
}

function NextStep(): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className={styles.nextStep}>
      <strong>{t("report.nextStep.heading")}</strong>
      <p>
        <Trans i18nKey="report.nextStep.text" components={{ code: <code /> }} />
      </p>
      <a href="#repair">{t("report.nextStep.link")}</a>
    </div>
  );
}

// Only the compact path keeps these; the rebuild fallback carries everything else over
const FALLBACK_LOSSES: (keyof LostObjects)[] = ["forms", "reports", "macros", "modules"];

function Contents({ lost }: { lost: LostObjects | null }): JSX.Element {
  const { t } = useTranslation();
  if (!lost) {
    return <p className={styles.note}>{t("report.contents.unreadable")}</p>;
  }
  if (totalLost(lost) === 0) {
    return <p className={styles.note}>{t("report.contents.empty")}</p>;
  }
  return <p className={styles.note}>{t("report.contents.list", { objects: describeLost(lost) })}</p>;
}

function FallbackWarning({ lost }: { lost: LostObjects | null }): JSX.Element | null {
  const { t } = useTranslation();
  const atRisk = lost ? describeLost(lost, FALLBACK_LOSSES) : "";
  if (!atRisk) return null;
  return (
    <div className={styles.lost}>
      <StatusPill tone="warn">{t("report.fallback.pill")}</StatusPill>
      <p className={styles.note}>
        {t("report.fallback.text", { objects: atRisk })}
      </p>
    </div>
  );
}

/** Without the objects check nothing is known about the catalog, so only the general promise is shown. */
function LostSummary({ report }: { report: Diagnosis }): JSX.Element {
  const { t } = useTranslation();
  const checked = report.checks.includes("objects");
  return (
    <>
      <p>{t("report.keepsEverything")}</p>
      {checked && <Contents lost={report.lost} />}
      {checked && <FallbackWarning lost={report.lost} />}
    </>
  );
}

type ReportProps = ExportInput & { source: () => FileSource | null; createWorker?: () => Worker };

export function Report({ file, options, report, source, createWorker }: ReportProps): JSX.Element {
  const { t } = useTranslation();
  const note = incidentNote(report);
  return (
    <div className={styles.report}>
      <Verdict report={report} />
      <FileFactsList facts={report.file} />
      <LostSummary report={report} />
      {note && <p className={styles.note}>{t(note)}</p>}
      {report.tables.length > 0 && <NextStep />}
      <FindingsSection findings={report.findings} checks={report.checks} />
      <TablesSection tables={report.tables} findings={report.findings} source={source} createWorker={createWorker} />
      <ExportBar file={file} options={options} report={report} />
    </div>
  );
}
