import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import styles from "./DownloadButton.module.scss";

export const SCRIPT_NAME = "MDB_repair.cmd";

/** Download link for the repair script, styled like a react-lib primary button. */
export function DownloadButton(): JSX.Element {
  const { t } = useTranslation();
  return (
    <a className={`button button-primary ${styles.download}`} href={`${import.meta.env.BASE_URL}${SCRIPT_NAME}`} download>
      {t("download.label")}
    </a>
  );
}
