// Wiring of the shared i18n setup to this app: its catalogs, languages and document title. English is the default.
// Only the UI imports this module; src/core stays free of it (it runs in a web worker).
import { createI18n } from "./shared/createI18n";
import de from "./de.json";
import en from "./en.json";

export const LANGUAGES = ["en", "de"] as const;
export type Language = (typeof LANGUAGES)[number];
export const LANGUAGE_KEY = "mdb-repair.language";

export const i18nController = createI18n<Language>({
  resources: { en: { translation: en }, de: { translation: de } },
  defaultLanguage: "en",
  supportedLanguages: LANGUAGES,
  storageKey: LANGUAGE_KEY,
  onLanguageChange: () => {
    document.title = i18nController.i18n.t("meta.title");
    document.querySelector('meta[name="description"]')?.setAttribute("content", i18nController.i18n.t("meta.description"));
  },
});

export const i18n = i18nController.i18n;
export const initI18n = i18nController.init;
