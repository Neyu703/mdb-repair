import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../core/report";
import { createAppStore } from "./diagnosis";
import {
  OPTIONS_KEY,
  checkToggled,
  parseOptions,
  presetApplied,
  presetOf,
  readOptions,
  rowLimitChanged,
  sameOptions,
  selectOptions,
  writeOptions,
} from "./options";

const quick = { header: true, tables: true, columns: false, keys: false, values: false, objects: true, names: true, incident: true };
const failing = {
  getItem: (): string => {
    throw new Error("gesperrt");
  },
  setItem: (): void => {
    throw new Error("voll");
  },
};

describe("options-Slice", () => {
  it("schaltet Prüfungen, Voreinstellungen und Zeilenlimit", () => {
    const store = createAppStore();
    store.dispatch(checkToggled({ check: "names", enabled: false }));
    expect(selectOptions(store.getState()).enabled.names).toBe(false);

    store.dispatch(presetApplied("quick"));
    expect(selectOptions(store.getState()).enabled).toEqual(quick);

    store.dispatch(presetApplied("thorough"));
    expect(selectOptions(store.getState()).enabled).toEqual(DEFAULT_OPTIONS.enabled);

    store.dispatch(rowLimitChanged(10_000));
    expect(selectOptions(store.getState()).rowLimit).toBe(10_000);
  });
});

describe("presetOf", () => {
  it("erkennt Schnell, Gründlich und eigene Auswahl", () => {
    expect(presetOf(DEFAULT_OPTIONS)).toBe("thorough");
    expect(presetOf({ ...DEFAULT_OPTIONS, enabled: quick })).toBe("quick");
    expect(presetOf({ ...DEFAULT_OPTIONS, enabled: { ...quick, header: false } })).toBeNull();
  });
});

describe("sameOptions", () => {
  it("vergleicht Schalter und Zeilenlimit", () => {
    expect(sameOptions(DEFAULT_OPTIONS, { ...DEFAULT_OPTIONS, enabled: { ...DEFAULT_OPTIONS.enabled } })).toBe(true);
    expect(sameOptions(DEFAULT_OPTIONS, { ...DEFAULT_OPTIONS, rowLimit: 1000 })).toBe(false);
    expect(sameOptions(DEFAULT_OPTIONS, { ...DEFAULT_OPTIONS, enabled: quick })).toBe(false);
  });
});

describe("parseOptions", () => {
  it("nimmt ohne oder mit kaputtem Eintrag die Standardoptionen", () => {
    expect(parseOptions(null)).toEqual(DEFAULT_OPTIONS);
    expect(parseOptions("{kaputt")).toEqual(DEFAULT_OPTIONS);
    expect(parseOptions("42")).toEqual(DEFAULT_OPTIONS);
    expect(parseOptions('{"enabled":"ja","rowLimit":"viel"}')).toEqual(DEFAULT_OPTIONS);
  });

  it("übernimmt gültige Werte und ersetzt unbekannte oder falsche", () => {
    const raw = JSON.stringify({ enabled: { values: false, keys: "nein", unbekannt: true }, rowLimit: 100_000, extra: 1 });
    expect(parseOptions(raw)).toEqual({ enabled: { ...DEFAULT_OPTIONS.enabled, values: false }, rowLimit: 100_000 });
    expect(parseOptions(JSON.stringify({ rowLimit: 500 })).rowLimit).toBe(0);
  });
});

describe("readOptions und writeOptions", () => {
  it("lesen und schreiben den Eintrag", () => {
    const items: Record<string, string> = {};
    const storage = { getItem: (key: string) => items[key] ?? null, setItem: (key: string, value: string) => void (items[key] = value) };
    writeOptions(storage, { ...DEFAULT_OPTIONS, rowLimit: 1000 });
    expect(items[OPTIONS_KEY]).toBeDefined();
    expect(readOptions(storage).rowLimit).toBe(1000);
  });

  it("überstehen einen gesperrten Speicher", () => {
    expect(readOptions(failing)).toEqual(DEFAULT_OPTIONS);
    expect(() => writeOptions(failing, DEFAULT_OPTIONS)).not.toThrow();
  });
});
