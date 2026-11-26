import { describe, expect, it } from "vitest";
import type { Diagnosis } from "../core/report";
import { cleared, createAppStore, failed, selectScan, started, succeeded } from "./diagnosis";
import type { FileInfo } from "./diagnosis";

const report: Diagnosis = { verdict: "rescuable", tables: [], lost: null, incidentTable: "absent" };
const file: FileInfo = { name: "a.mdb", size: 4096, modified: 1_700_000_000_000 };

describe("scan-Slice", () => {
  it("beginnt im Ruhezustand", () => {
    expect(selectScan(createAppStore().getState())).toEqual({ status: "idle" });
  });

  it("durchläuft Lesen, Ergebnis und Zurücksetzen", () => {
    const store = createAppStore();
    store.dispatch(started(file));
    expect(selectScan(store.getState())).toEqual({ status: "reading", file });
    store.dispatch(succeeded({ file, report }));
    expect(selectScan(store.getState())).toEqual({ status: "ready", file, report });
    store.dispatch(cleared());
    expect(selectScan(store.getState())).toEqual({ status: "idle" });
  });

  it("speichert einen Fehler", () => {
    const store = createAppStore();
    store.dispatch(started(file));
    store.dispatch(failed({ file, error: "kaputt" }));
    expect(store.getState().scan).toEqual({ status: "failed", file, error: "kaputt" });
  });
});
