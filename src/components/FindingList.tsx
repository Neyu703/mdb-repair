import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { StatusPill } from "@neyu703/react-lib";
import { sortFindings } from "../core/report";
import type { Finding } from "../core/report";
import { renderMessage } from "../i18n/render";
import { SEVERITY_TONES, checkLabel, locationOf, severityLabel } from "./format";
import styles from "./FindingList.module.scss";

function FindingItem({ finding, showTable }: { finding: Finding; showTable: boolean }): JSX.Element {
  useTranslation();
  const location = locationOf(showTable ? finding : { column: finding.column });
  return (
    <li className={styles.finding}>
      <div className={styles.head}>
        <StatusPill tone={SEVERITY_TONES[finding.severity]}>{severityLabel(finding.severity)}</StatusPill>
        <strong className={styles.title}>{renderMessage(finding.title)}</strong>
      </div>
      <p className={styles.detail}>{renderMessage(finding.detail)}</p>
      <p className={styles.meta}>{[checkLabel(finding.check), location].filter(Boolean).join(" · ")}</p>
    </li>
  );
}

/** Findings, errors first; inside a table row the table name is left out. */
export function FindingList({ findings, label, showTable = true }: { findings: Finding[]; label: string; showTable?: boolean }): JSX.Element {
  return (
    <ul className={styles.findings} aria-label={label}>
      {sortFindings(findings).map((finding, index) => (
        <FindingItem key={`${finding.check}-${index}`} finding={finding} showTable={showTable} />
      ))}
    </ul>
  );
}
