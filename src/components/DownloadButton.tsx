import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import styles from "./DownloadButton.module.scss";

const LATEST = "https://github.com/Neyu703/mdb-repair/releases/latest/download";
export const PROGRAM_URLS = { x64: `${LATEST}/mdb-rebuild-64.exe`, x86: `${LATEST}/mdb-rebuild-32.exe` } as const;

/** Download links for both builds of the repair program, styled like react-lib buttons. */
export function DownloadButton(): JSX.Element {
  const { t } = useTranslation();
  return (
    <p className={styles.downloads}>
      <a className={`button button-primary ${styles.download}`} href={PROGRAM_URLS.x64}>
        {t("download.label")}
      </a>
      <a className={styles.other} href={PROGRAM_URLS.x86}>
        {t("download.label32")}
      </a>
    </p>
  );
}
