import type en from "./en.json";

// Typed keys: t("typo") fails the type check. English is the reference catalog; de.json must have the same keys.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof en };
    keySeparator: false;
    nsSeparator: false;
  }
}
