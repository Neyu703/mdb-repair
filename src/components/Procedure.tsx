import type { JSX } from "react";
import { Trans, useTranslation } from "react-i18next";
import { ProtocolPreview } from "./ProtocolPreview";
import styles from "./Procedure.module.scss";

/** What a repair run looks like and does, below the check area; no card, it only explains. */
export function Procedure(): JSX.Element {
  const { t } = useTranslation();
  return (
    <section className={styles.procedure} aria-labelledby="procedure-heading">
      <h2 id="procedure-heading">{t("procedure.heading")}</h2>
      <ProtocolPreview />
      <details className={styles.details}>
        <summary>{t("procedure.stepsSummary")}</summary>
        <ol>
          <li><Trans i18nKey="procedure.step1" components={{ code: <code /> }} /></li>
          <li>{t("procedure.step2")}</li>
          <li>{t("procedure.step3")}</li>
          <li>{t("procedure.step4")}</li>
          <li><Trans i18nKey="procedure.step5" components={{ code: <code /> }} /></li>
          <li>{t("procedure.step6")}</li>
          <li>{t("procedure.step7")}</li>
        </ol>
      </details>
      <details className={styles.details}>
        <summary>{t("procedure.lossSummary")}</summary>
        <p>{t("procedure.lossMain")}</p>
        <p>{t("procedure.lossLive")}</p>
      </details>
    </section>
  );
}
