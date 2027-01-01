import type { JSX } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Trans, useTranslation } from "react-i18next";
import { LanguageSwitcher } from "@neyu703/react-lib/i18n";
import { i18nController } from "../i18n";
import { DiagnosisPanel } from "./DiagnosisPanel";
import { Procedure } from "./Procedure";
import { RepairPanel } from "./RepairPanel";
import { UpdateBanner } from "./UpdateBanner";
import styles from "./App.module.scss";

export const REPOSITORY_URL = "https://github.com/Neyu703/mdb-repair";

export const APP_URL = `${REPOSITORY_URL}/releases/download/app-updates/mdb-repair-setup.exe`;

export function App({ createWorker }: { createWorker?: () => Worker }): JSX.Element {
  const { t } = useTranslation();
  return (
    <main className={`container ${styles.page}`}>
      <UpdateBanner />
      <header className={styles.header}>
        <div className={styles.topline}>
          <LanguageSwitcher controller={i18nController} label={t("language.label")} names={{ en: t("language.name.en"), de: t("language.name.de") }} />
        </div>
        <h1>{t("app.title")}</h1>
        <p className={styles.message}>
          <span className={styles.messageLabel}>{t("app.accessReports")}</span> <code>{t("app.accessMessage")}</code>
        </p>
        <p className={styles.purpose}>{t("app.purpose")}</p>
        {!isTauri() && (
          <p className={styles.desktop}>
            <a href={APP_URL}>{t("app.desktop")}</a>
          </p>
        )}
      </header>
      <div className={styles.panels}>
        <div className={styles.check}>
          <DiagnosisPanel createWorker={createWorker} />
        </div>
        <div className={styles.repair}>
          <RepairPanel />
        </div>
        <div className={styles.procedure}>
          <Procedure />
        </div>
      </div>
      <footer className={styles.footer}>
        <p><Trans i18nKey="app.footerRequirements" components={{ code: <code /> }} /></p>
        <p>{t("app.footerSmartScreen")}</p>
        <p><a href={REPOSITORY_URL}>{t("app.source")}</a></p>
      </footer>
    </main>
  );
}
