import type { JSX } from "react";
import styles from "./Toggle.module.scss";

type Props = {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Second line under the label, linked as the switch's description. */
  description?: string;
};

/** On/off switch: a native checkbox with role="switch", so keyboard and screen readers work as usual. */
export function Toggle({ id, label, checked, onChange, description }: Props): JSX.Element {
  const descriptionId = `${id}-description`;
  return (
    <div className={styles.toggle}>
      <input
        id={id}
        className={styles.input}
        type="checkbox"
        role="switch"
        checked={checked}
        aria-describedby={description ? descriptionId : undefined}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span className={styles.text}>
        <label htmlFor={id} className={styles.label}>{label}</label>
        {description && <span id={descriptionId} className={styles.description}>{description}</span>}
      </span>
    </div>
  );
}
