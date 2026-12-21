// App-independent language switch, meant to move into @neyu703/react-lib (subpath ./i18n). Needs react-lib's Segmented.
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Segmented } from "@neyu703/react-lib";
import type { I18nController } from "./createI18n";
import styles from "./LanguageSwitcher.module.scss";

type Props<Language extends string> = {
  controller: I18nController<Language>;
  /** Accessible name of the group, in the current language. */
  label: string;
  /** Full name of each language, shown as tooltip; each in its own language ("Deutsch"). */
  names: Record<Language, string>;
  id?: string;
};

/** Short language codes as a segmented control: keyboard operable, the current language is `aria-pressed`. */
export function LanguageSwitcher<Language extends string>({ controller, label, names, id = "language-switcher" }: Props<Language>): JSX.Element {
  const { i18n } = useTranslation();
  return (
    <div className={styles.switcher}>
      <Segmented
        id={id}
        label={label}
        value={i18n.language}
        options={controller.languages.map((language): [string, string, string] => [language, language.toUpperCase(), names[language]])}
        onPick={(language) => {
          if (controller.isLanguage(language)) void controller.setLanguage(language);
        }}
      />
    </div>
  );
}
