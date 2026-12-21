import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { FileFacts } from "../core/report";
import { describeFacts } from "./format";
import styles from "./Report.module.scss";

/** What the file header says: format, size, page size, creation date, password. */
export function FileFactsList({ facts }: { facts: FileFacts }): JSX.Element {
  const { t } = useTranslation();
  return (
    <dl className={styles.facts} aria-label={t("facts.heading")}>
      {describeFacts(facts).map(([label, value]) => (
        <div key={label} className={styles.fact}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
