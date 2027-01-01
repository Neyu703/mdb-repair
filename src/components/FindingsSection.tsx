import { useState } from "react";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Segmented } from "@neyu703/react-lib";
import type { CheckId, Finding, Severity } from "../core/report";
import { FindingList } from "./FindingList";
import { number, skippedChecks } from "./format";
import styles from "./Report.module.scss";

type Filter = "all" | Severity;

const FILTERS: Filter[] = ["all", "error", "warning", "info"];

function NotChecked({ checks }: { checks: CheckId[] }): JSX.Element | null {
  const { t } = useTranslation();
  const skipped = skippedChecks(checks);
  if (skipped.length === 0) return null;
  return <p className={styles.note}>{t("findings.notChecked", { checks: skipped.join(", ") })}</p>;
}

/** All findings of the file, filterable by severity. */
export function FindingsSection({ findings, checks }: { findings: Finding[]; checks: CheckId[] }): JSX.Element {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>("all");
  const count = (key: Filter): number => (key === "all" ? findings.length : findings.filter(({ severity }) => severity === key).length);
  const shown = filter === "all" ? findings : findings.filter(({ severity }) => severity === filter);

  return (
    <section className={styles.section} aria-labelledby="findings-heading">
      <h3 id="findings-heading" className={styles.heading}>{t("findings.heading")}</h3>
      {findings.length === 0 ? (
        <p className={styles.note}>{t("findings.none")}</p>
      ) : (
        <>
          <div className={styles.filterScroll}>
            <Segmented
              id="findings-filter"
              label={t("findings.filter")}
              value={filter}
              options={FILTERS.map((key) => [key, t("findings.filterOption", { label: t(`findings.filters.${key}`), count: number(count(key)) })])}
              onPick={(key) => setFilter(key as Filter)}
            />
          </div>
          {shown.length > 0 ? (
            <FindingList findings={shown} label={t("findings.list")} />
          ) : (
            <p className={styles.note}>{t("findings.noneOfKind")}</p>
          )}
        </>
      )}
      <NotChecked checks={checks} />
    </section>
  );
}
