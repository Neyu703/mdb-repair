import type { JSX } from "react";
import type { Finding } from "../core/report";
import { FindingList } from "./FindingList";
import styles from "./DiagnosisPanel.module.scss";

/** An unreadable file still shows what the header check found, so the user learns why. */
export function FailedReport({ error, findings }: { error: string; findings: Finding[] }): JSX.Element {
  return (
    <>
      <p className={styles.error} role="alert"><span aria-hidden="true">✕ </span>{error}</p>
      {findings.length > 0 && <FindingList findings={findings} label="Befunde zum Dateikopf" />}
    </>
  );
}
