import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";
import { Segmented, Select } from "@neyu703/react-lib";
import { CHECK_IDS, CHECK_INFO } from "../core/report";
import type { CheckId } from "../core/report";
import { ROW_LIMITS, checkToggled, presetApplied, presetOf, rowLimitChanged, selectOptions } from "../store/options";
import type { Preset } from "../store/options";
import type { AppDispatch } from "../store/diagnosis";
import { checkDescription, checkLabel, number } from "./format";
import { Toggle } from "./Toggle";
import styles from "./OptionsPanel.module.scss";

const PRESETS: Preset[] = ["quick", "thorough"];

function describeCheck(check: CheckId, deepNote: string): string {
  return CHECK_INFO[check].deep ? `${checkDescription(check)} · ${deepNote}` : checkDescription(check);
}

/** Collapsed by default: most people scan with the stored or default options. */
export function OptionsPanel(): JSX.Element {
  const { t } = useTranslation();
  const options = useSelector(selectOptions);
  const dispatch = useDispatch<AppDispatch>();
  const active = CHECK_IDS.filter((id) => options.enabled[id]).length;

  return (
    <details className={styles.options}>
      <summary className={styles.summary}>
        <span className={styles.title}>{t("options.title")}</span>
        <span className={styles.count}>{t("options.count", { active, total: CHECK_IDS.length })}</span>
      </summary>
      <div className={styles.body}>
        <Segmented
          id="options-preset"
          label={t("options.preset")}
          value={presetOf(options) ?? ""}
          options={PRESETS.map((preset): [string, string, string] => [preset, t(`options.presets.${preset}.label`), t(`options.presets.${preset}.hint`)])}
          onPick={(preset) => dispatch(presetApplied(preset as Preset))}
        />
        <ul className={styles.checks}>
          {CHECK_IDS.map((check) => (
            <li key={check}>
              <Toggle
                id={`check-${check}`}
                label={checkLabel(check)}
                description={describeCheck(check, t("options.deepNote"))}
                checked={options.enabled[check]}
                onChange={(enabled) => dispatch(checkToggled({ check, enabled }))}
              />
            </li>
          ))}
        </ul>
        <div className={styles.rowLimit}>
          <span aria-hidden="true">{t("options.valuesIn")}</span>
          <Select
            id="options-row-limit"
            label={t("options.rowLimit")}
            value={String(options.rowLimit)}
            options={ROW_LIMITS.map((limit): [string, string] => [String(limit), limit === 0 ? t("options.allRows") : t("options.rowsPerTable", { count: number(limit) })])}
            onChange={(value) => dispatch(rowLimitChanged(Number(value)))}
          />
        </div>
        <p className={styles.note}>{t("options.note")}</p>
      </div>
    </details>
  );
}
