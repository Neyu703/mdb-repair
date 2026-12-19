import type { JSX } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Segmented, Select } from "@neyu703/react-lib";
import { CHECK_IDS, CHECK_INFO } from "../core/report";
import type { CheckId } from "../core/report";
import { ROW_LIMITS, checkToggled, presetApplied, presetOf, rowLimitChanged, selectOptions } from "../store/options";
import type { Preset } from "../store/options";
import type { AppDispatch } from "../store/diagnosis";
import { number } from "./format";
import { Toggle } from "./Toggle";
import styles from "./OptionsPanel.module.scss";

export const DEEP_NOTE = "gründlich, dauert bei großen Dateien länger";

const PRESETS: [Preset, string, string][] = [
  ["quick", "Schnell", "Nur die schnellen Prüfungen"],
  ["thorough", "Gründlich", "Alle Prüfungen"],
];

const ROW_LIMIT_OPTIONS = ROW_LIMITS.map((limit): [string, string] => [
  String(limit),
  limit === 0 ? "Alle Zeilen" : `${number(limit)} Zeilen je Tabelle`,
]);

function describeCheck(check: CheckId): string {
  const { description, deep } = CHECK_INFO[check];
  return deep ? `${description} · ${DEEP_NOTE}` : description;
}

/** Collapsed by default: most people scan with the stored or default options. */
export function OptionsPanel(): JSX.Element {
  const options = useSelector(selectOptions);
  const dispatch = useDispatch<AppDispatch>();
  const active = CHECK_IDS.filter((id) => options.enabled[id]).length;

  return (
    <details className={styles.options}>
      <summary className={styles.summary}>
        <span className={styles.title}>Prüfoptionen</span>
        <span className={styles.count}>{`${active} von ${CHECK_IDS.length} Prüfungen`}</span>
      </summary>
      <div className={styles.body}>
        <Segmented
          id="options-preset"
          label="Voreinstellung"
          value={presetOf(options) ?? ""}
          options={PRESETS}
          onPick={(preset) => dispatch(presetApplied(preset as Preset))}
        />
        <ul className={styles.checks}>
          {CHECK_IDS.map((check) => (
            <li key={check}>
              <Toggle
                id={`check-${check}`}
                label={CHECK_INFO[check].label}
                description={describeCheck(check)}
                checked={options.enabled[check]}
                onChange={(enabled) => dispatch(checkToggled({ check, enabled }))}
              />
            </li>
          ))}
        </ul>
        <div className={styles.rowLimit}>
          <span aria-hidden="true">Werte prüfen in</span>
          <Select
            id="options-row-limit"
            label="Zeilen je Tabelle"
            value={String(options.rowLimit)}
            options={ROW_LIMIT_OPTIONS}
            onChange={(value) => dispatch(rowLimitChanged(Number(value)))}
          />
        </div>
        <p className={styles.note}>Weniger Zeilen machen die gründlichen Prüfungen bei großen Dateien schneller, finden dann aber nicht alles.</p>
      </div>
    </details>
  );
}
