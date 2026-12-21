import { useState } from "react";
import type { JSX } from "react";
import { Segmented } from "@neyu703/react-lib";
import type { CheckId, Finding, Severity } from "../core/report";
import { FindingList } from "./FindingList";
import { number, skippedChecks } from "./format";
import styles from "./Report.module.scss";

type Filter = "all" | Severity;

const FILTERS: [Filter, string][] = [
  ["all", "Alle"],
  ["error", "Fehler"],
  ["warning", "Warnungen"],
  ["info", "Hinweise"],
];

function NotChecked({ checks }: { checks: CheckId[] }): JSX.Element | null {
  const skipped = skippedChecks(checks);
  if (skipped.length === 0) return null;
  return <p className={styles.note}>Nicht geprüft: {skipped.join(", ")}. Einschalten unter „Prüfoptionen“.</p>;
}

/** All findings of the file, filterable by severity. */
export function FindingsSection({ findings, checks }: { findings: Finding[]; checks: CheckId[] }): JSX.Element {
  const [filter, setFilter] = useState<Filter>("all");
  const count = (key: Filter): number => (key === "all" ? findings.length : findings.filter(({ severity }) => severity === key).length);
  const shown = filter === "all" ? findings : findings.filter(({ severity }) => severity === filter);

  return (
    <section className={styles.section} aria-labelledby="findings-heading">
      <h3 id="findings-heading" className={styles.heading}>Befunde</h3>
      {findings.length === 0 ? (
        <p className={styles.note}>Die eingeschalteten Prüfungen fanden nichts Auffälliges.</p>
      ) : (
        <>
          <Segmented
            id="findings-filter"
            label="Befunde filtern"
            value={filter}
            options={FILTERS.map(([key, text]) => [key, `${text} (${number(count(key))})`])}
            onPick={(key) => setFilter(key as Filter)}
          />
          {shown.length > 0 ? (
            <FindingList findings={shown} label="Befunde" />
          ) : (
            <p className={styles.note}>Keine Befunde dieser Art.</p>
          )}
        </>
      )}
      <NotChecked checks={checks} />
    </section>
  );
}
