import type { JSX } from "react";
import { StatusPill } from "@neyu703/react-lib";
import { CHECK_INFO, sortFindings } from "../core/report";
import type { Finding } from "../core/report";
import { SEVERITY_LABELS, SEVERITY_TONES, locationOf } from "./format";
import styles from "./FindingList.module.scss";

function FindingItem({ finding, showTable }: { finding: Finding; showTable: boolean }): JSX.Element {
  const location = locationOf(showTable ? finding : { column: finding.column });
  return (
    <li className={styles.finding}>
      <div className={styles.head}>
        <StatusPill tone={SEVERITY_TONES[finding.severity]}>{SEVERITY_LABELS[finding.severity]}</StatusPill>
        <strong className={styles.title}>{finding.title}</strong>
      </div>
      <p className={styles.detail}>{finding.detail}</p>
      <p className={styles.meta}>{[CHECK_INFO[finding.check].label, location].filter(Boolean).join(" · ")}</p>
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
