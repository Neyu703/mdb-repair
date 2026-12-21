// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createI18n } from "./createI18n";
import type { I18nOptions, LanguageStorage } from "./createI18n";

type Language = "en" | "de";
const resources = { en: { translation: { hello: "Hello" } }, de: { translation: { hello: "Hallo" } } };
const KEY = "test.language";

const memoryStorage = (initial: Record<string, string> = {}): LanguageStorage & { data: Record<string, string> } => {
  const data = { ...initial };
  return { data, getItem: (key) => data[key] ?? null, setItem: (key, value) => void (data[key] = value) };
};

function setup(overrides: Partial<I18nOptions<Language>> = {}) {
  return createI18n<Language>({
    resources,
    defaultLanguage: "en",
    supportedLanguages: ["en", "de"],
    storageKey: KEY,
    storage: () => memoryStorage(),
    preferred: () => [],
    ...overrides,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.lang = "";
});

describe("detectLanguage", () => {
  const { detectLanguage } = setup();

  it("prefers a valid stored choice", () => {
    expect(detectLanguage("de", ["en-US"])).toBe("de");
  });

  it("ignores an unsupported stored choice and takes the first supported browser language", () => {
    expect(detectLanguage("fr", ["fr-FR", "de-AT", "en"])).toBe("de");
  });

  it("reduces regional tags and ignores the case", () => {
    expect(detectLanguage(null, ["DE-at"])).toBe("de");
  });

  it("falls back to the default language", () => {
    expect(detectLanguage(null, ["fr", "es-ES"])).toBe("en");
    expect(detectLanguage(null, [])).toBe("en");
  });
});

describe("init and setLanguage", () => {
  it("starts in the stored language and mirrors it in <html lang>", async () => {
    const onLanguageChange = vi.fn();
    const controller = setup({ storage: () => memoryStorage({ [KEY]: "de" }), onLanguageChange });
    await controller.init();
    expect((controller.i18n.t as (key: string) => string)("hello")).toBe("Hallo");
    expect(document.documentElement.lang).toBe("de");
    expect(onLanguageChange).toHaveBeenCalledWith("de");
  });

  it("follows the browser language when nothing is stored", async () => {
    const controller = setup({ preferred: () => ["de-AT"] });
    await controller.init();
    expect(controller.i18n.language).toBe("de");
  });

  it("remembers a switch and reports it", async () => {
    const storage = memoryStorage();
    const onLanguageChange = vi.fn();
    const controller = setup({ storage: () => storage, onLanguageChange });
    await controller.init();
    await controller.setLanguage("de");
    expect(storage.data[KEY]).toBe("de");
    expect(document.documentElement.lang).toBe("de");
    expect(onLanguageChange).toHaveBeenLastCalledWith("de");
  });

  it("works without a change callback", async () => {
    const controller = setup();
    await controller.init();
    await controller.setLanguage("de");
    expect((controller.i18n.t as (key: string) => string)("hello")).toBe("Hallo");
  });

  it("does not report a language it does not support", async () => {
    const onLanguageChange = vi.fn();
    const controller = setup({ onLanguageChange });
    await controller.init();
    onLanguageChange.mockClear();
    controller.i18n.emit("languageChanged", "fr");
    expect(onLanguageChange).not.toHaveBeenCalled();
    expect(controller.isLanguage("fr")).toBe(false);
  });

  it("copes with a storage that throws or is missing", async () => {
    const throwing: LanguageStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const controller = setup({ storage: () => throwing, preferred: () => ["de"] });
    await controller.init();
    expect(controller.i18n.language).toBe("de");
    await expect(controller.setLanguage("en")).resolves.toBeUndefined();
    expect(controller.i18n.language).toBe("en");

    const absent = setup({ storage: () => undefined });
    await absent.init();
    await absent.setLanguage("de");
    expect(absent.i18n.language).toBe("de");
  });

  it("copes with a failing preference lookup", async () => {
    let calls = 0;
    const controller = setup({
      preferred: () => {
        if (calls++ === 0) throw new Error("no navigator");
        return [];
      },
    });
    await controller.init();
    expect(controller.i18n.language).toBe("en");
  });

  it("uses localStorage and navigator.languages by default", async () => {
    window.localStorage.removeItem(KEY);
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["de-DE"]);
    const controller = createI18n<Language>({ resources, defaultLanguage: "en", supportedLanguages: ["en", "de"], storageKey: KEY });
    await controller.init();
    expect(controller.i18n.language).toBe("de");
    await controller.setLanguage("en");
    expect(window.localStorage.getItem(KEY)).toBe("en");
    window.localStorage.removeItem(KEY);
  });

  it("survives a browser that blocks localStorage", async () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    const controller = createI18n<Language>({ resources, defaultLanguage: "en", supportedLanguages: ["en", "de"], storageKey: KEY, preferred: () => [] });
    await controller.init();
    await controller.setLanguage("de");
    expect(controller.i18n.language).toBe("de");
  });
});
