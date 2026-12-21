import type { JSX } from "react";
import styles from "./DownloadButton.module.scss";

export const SCRIPT_NAME = "MDB_reparieren.cmd";

/** Download link for the repair script, styled like a react-lib primary button. */
export function DownloadButton(): JSX.Element {
  return (
    <a className={`button button-primary ${styles.download}`} href={`${import.meta.env.BASE_URL}${SCRIPT_NAME}`} download>
      Reparaturskript herunterladen
    </a>
  );
}
