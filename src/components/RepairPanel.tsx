import type { JSX } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DownloadButton } from "./DownloadButton";
import styles from "./RepairPanel.module.scss";

export function RepairPanel(): JSX.Element {
  const { t } = useTranslation();
  return (
    <section id="repair" className={styles.panel} aria-labelledby="repair-heading">
      <h2 id="repair-heading">{t("repair.heading")}</h2>
      <p className={styles.lead}>
        {t("repair.lead")}
      </p>
      <DownloadButton />
      <ol className={styles.steps}>
        <li>{t("repair.step1")}</li>
        <li>
          <Trans i18nKey="repair.step2" components={{ kbd: <kbd /> }} />
        </li>
        <li><Trans i18nKey="repair.step3" components={{ code: <code /> }} /></li>
      </ol>
      <p className={styles.note}>{t("repair.note")}</p>
    </section>
  );
}
