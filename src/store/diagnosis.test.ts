import { describe, expect, it, vi } from "vitest";
import { message } from "../core/message";
import { DEFAULT_OPTIONS } from "../core/report";
import type { Diagnosis } from "../core/report";
import { cleared, createAppStore, failed, progressed, selectScan, started, succeeded } from "./diagnosis";
import type { FileInfo } from "./diagnosis";
import { OPTIONS_KEY, checkToggled, selectOptions } from "./options";
import type { OptionsStorage } from "./options";

const report: Diagnosis = {
  verdict: "rescuable",
  file: { format: null, pageSize: null, size: 4096, creationDate: null, hasPassword: false },
  tables: [],
  findings: [],
  lost: null,
  incidentTable: "absent",
  checks: [],
};
const file: FileInfo = { name: "a.mdb", size: 4096, modified: 1_700_000_000_000 };
const options = DEFAULT_OPTIONS;

function memoryStorage(initial: Record<string, string> = {}): OptionsStorage & { items: Record<string, string> } {
  const items = { ...initial };
  return {
    items,
    getItem: (key) => items[key] ?? null,
    setItem: (key, value) => {
      items[key] = value;
    },
  };
}

describe("scan slice", () => {
  it("starts idle with the default options", () => {
    const state = createAppStore().getState();
    expect(selectScan(state)).toEqual({ status: "idle" });
    expect(selectOptions(state)).toEqual(DEFAULT_OPTIONS);
  });

  it("goes through reading, result and reset", () => {
    const store = createAppStore();
    store.dispatch(started({ file, options }));
    expect(selectScan(store.getState())).toEqual({ status: "reading", file, options });
    store.dispatch(succeeded({ file, options, report }));
    expect(selectScan(store.getState())).toEqual({ status: "ready", file, options, report });
    store.dispatch(cleared());
    expect(selectScan(store.getState())).toEqual({ status: "idle" });
  });

  it("stores an error together with findings", () => {
    const store = createAppStore();
    const findings = [{ check: "header", severity: "error", title: message("header.truncated.title"), detail: message("header.truncated.detail", { pageSize: 4096, rest: 100 }) }] as const;
    store.dispatch(started({ file, options }));
    store.dispatch(failed({ file, options, error: message("worker.unreadable"), findings: [...findings] }));
    expect(store.getState().scan).toEqual({ status: "failed", file, options, error: message("worker.unreadable"), findings });
  });
});

describe("createAppStore with storage", () => {
  it("loads stored options and writes back real changes only", () => {
    const storage = memoryStorage({ [OPTIONS_KEY]: JSON.stringify({ ...DEFAULT_OPTIONS, rowLimit: 1000 }) });
    const setItem = vi.spyOn(storage, "setItem");
    const store = createAppStore(storage);
    expect(selectOptions(store.getState()).rowLimit).toBe(1000);

    store.dispatch(started({ file, options }));
    expect(setItem).not.toHaveBeenCalled();

    store.dispatch(checkToggled({ check: "values", enabled: false }));
    expect(JSON.parse(storage.items[OPTIONS_KEY])).toEqual({ enabled: { ...DEFAULT_OPTIONS.enabled, values: false }, rowLimit: 1000 });
  });
});

describe("progressed", () => {
  it("is ignored while no file is being read", () => {
    const store = createAppStore();
    store.dispatch(progressed({ done: 0, total: 1, table: "A" }));
    expect(store.getState().scan).toEqual({ status: "idle" });
  });
});
