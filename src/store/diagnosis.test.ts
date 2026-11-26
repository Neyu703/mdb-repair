import { expect, it } from "vitest";
import type { Diagnosis } from "../core/diagnosis";
import { cleared, createAppStore, failed, started, succeeded } from "./diagnosis";

it("speichert das aktuelle Ergebnis und kann die Diagnose zurücksetzen", () => {
  const store = createAppStore();
  const name = "Test.mdb";
  expect(store.getState()).toEqual({ status: "idle" });

  store.dispatch(started(name));
  expect(store.getState()).toEqual({ status: "reading", name });

  const report: Diagnosis = { tables: [], incidentId: "no-table" };
  store.dispatch(succeeded({ name, report }));
  expect(store.getState()).toEqual({ status: "ready", name, report });

  const error = "Datei nicht lesbar";
  store.dispatch(failed({ name, error }));
  expect(store.getState()).toEqual({ status: "failed", name, error });

  store.dispatch(cleared());
  expect(store.getState()).toEqual({ status: "idle" });
});
