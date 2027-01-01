import { useId, useState } from "react";
import type { FormEvent, JSX } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@neyu703/react-lib";
import styles from "./DiagnosisPanel.module.scss";

/** Asks for the password of an encrypted database; it stays in this browser tab. */
export function PasswordForm({ wrong, onSubmit }: { wrong: boolean; onSubmit: (password: string) => void }): JSX.Element {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const id = useId();

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (password) onSubmit(password);
  }

  return (
    <form className={styles.password} onSubmit={submit}>
      <label htmlFor={id}>{t("password.label")}</label>
      <div className={styles.passwordRow}>
        <input
          id={id}
          type="password"
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={wrong}
          aria-describedby={`${id}-hint`}
        />
        <Button type="submit" variant="primary" disabled={!password}>
          {t("password.submit")}
        </Button>
      </div>
      <p id={`${id}-hint`} className={styles.passwordHint}>{t("password.hint")}</p>
    </form>
  );
}
