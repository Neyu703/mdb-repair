// App-independent i18next setup, meant to move into @neyu703/react-lib (subpath ./i18n). It imports nothing from the app.
// The catalogs are bundled inline, so the first render is already translated. Browser language detection picks the
// first supported language ("de-AT" → "de"), the choice is kept in localStorage and mirrored in `<html lang>`.
import i18next from "i18next";
import type { i18n as I18nInstance, Resource } from "i18next";
import { initReactI18next } from "react-i18next";

/** The part of localStorage the language choice needs, so tests can pass a plain object. */
export type LanguageStorage = Pick<Storage, "getItem" | "setItem">;

export type I18nOptions<Language extends string> = {
  /** One entry per language: `{ en: { translation: {...} } }`. */
  resources: Resource;
  defaultLanguage: Language;
  supportedLanguages: readonly Language[];
  /** localStorage key of the remembered choice. */
  storageKey: string;
  /** Called after init and on every language change, e.g. to set the document title. */
  onLanguageChange?: (language: Language) => void;
  /** Where the choice is kept; defaults to localStorage (undefined when the browser blocks site data). */
  storage?: () => LanguageStorage | undefined;
  /** Browser languages in order of preference; defaults to navigator.languages. */
  preferred?: () => readonly string[];
};

export type I18nController<Language extends string> = {
  i18n: I18nInstance;
  languages: readonly Language[];
  isLanguage: (value: unknown) => value is Language;
  /** Stored choice, else the first supported browser language, else the default. */
  detectLanguage: (stored: string | null, preferred: readonly string[]) => Language;
  /** Initialises i18next in the detected language (synchronous in effect: the resources are inline). */
  init: () => Promise<void>;
  /** Switches the language and remembers it. */
  setLanguage: (language: Language) => Promise<void>;
};

// Merely touching localStorage throws when the browser blocks site data; the choice is then just not remembered
function browserStorage(): LanguageStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function createI18n<Language extends string>(options: I18nOptions<Language>): I18nController<Language> {
  const { resources, defaultLanguage, supportedLanguages, storageKey, onLanguageChange, storage = browserStorage, preferred = () => navigator.languages } = options;
  const i18n = i18next.createInstance();

  const isLanguage = (value: unknown): value is Language => supportedLanguages.some((language) => language === value);

  function detectLanguage(stored: string | null, browserLanguages: readonly string[]): Language {
    if (isLanguage(stored)) return stored;
    for (const tag of browserLanguages) {
      const primary = tag.toLowerCase().split("-")[0];
      if (isLanguage(primary)) return primary;
    }
    return defaultLanguage;
  }

  function readLanguage(): Language {
    try {
      return detectLanguage(storage()?.getItem(storageKey) ?? null, preferred());
    } catch {
      return detectLanguage(null, preferred());
    }
  }

  function writeLanguage(language: Language): void {
    try {
      storage()?.setItem(storageKey, language);
    } catch {
      // see readLanguage
    }
  }

  function applied(language: string): void {
    document.documentElement.lang = language;
    if (isLanguage(language)) onLanguageChange?.(language);
  }

  async function init(): Promise<void> {
    i18n.on("languageChanged", applied);
    await i18n.use(initReactI18next).init({
      lng: readLanguage(),
      fallbackLng: defaultLanguage,
      supportedLngs: [...supportedLanguages],
      resources,
      initAsync: false,
      // Flat keys with dots ("header.truncated.title"); values are rendered as text by React, not as HTML
      keySeparator: false,
      nsSeparator: false,
      interpolation: { escapeValue: false },
    });
    applied(i18n.language);
  }

  async function setLanguage(language: Language): Promise<void> {
    writeLanguage(language);
    await i18n.changeLanguage(language);
  }

  return { i18n, languages: supportedLanguages, isLanguage, detectLanguage, init, setLanguage };
}
