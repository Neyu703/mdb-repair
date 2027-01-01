import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import styles from "./ProtocolPreview.module.scss";

// The log of a run on a test database. The program writes English only, so the excerpt is not translated:
// it shows what the program really outputs.
export const SAMPLE_RUN: readonly string[] = [
  "Source: Orders.mdb",
  "every one of the 3 rows in 1 tables is in the result",
  "the index Id on STOERUNG was missing and has been created",
  "compacted with the Access engine: tables, queries, forms, reports and VBA are kept",
  "result: Orders_repaired.mdb",
];

/** Static excerpt of the program's log, so people know what to expect. */
export function ProtocolPreview(): JSX.Element {
  const { t } = useTranslation();
  return (
    <figure className={styles.figure}>
      <pre className={styles.log} tabIndex={0}>
        {SAMPLE_RUN.map((line) => (
          <span key={line}>{line}{"\n"}</span>
        ))}
      </pre>
      <figcaption className={styles.caption}>{t("protocol.caption")}</figcaption>
    </figure>
  );
}
