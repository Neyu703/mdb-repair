import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { Message } from "../core/message";
import type { Finding } from "../core/report";
import { renderMessage } from "../i18n/render";
import { FindingList } from "./FindingList";
import styles from "./DiagnosisPanel.module.scss";

/** An unreadable file still shows what the header check found, so the user learns why. */
export function FailedReport({ error, findings }: { error: Message; findings: Finding[] }): JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <p className={styles.error} role="alert"><span aria-hidden="true">✕ </span>{renderMessage(error)}</p>
      {findings.length > 0 && <FindingList findings={findings} label={t("failed.headerFindings")} />}
    </>
  );
}
