// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OPTIONS } from "../core/report";
import type { Finding } from "../core/report";
import { createAppStore } from "../store/diagnosis";
import type { FileInfo } from "../store/diagnosis";
import { rowLimitChanged } from "../store/options";
import { diagnosis } from "./__fixtures__/diagnosis";
import { workerFactory } from "./__fixtures__/fakeWorker";
import { WORKER_FAILED, createDiagnosisWorker, useDiagnosis } from "./useDiagnosis";

const report = diagnosis();
const options = DEFAULT_OPTIONS;
const MODIFIED = 1_700_000_000_000;
const database = (name = "a.mdb"): File => new File(["daten"], name, { lastModified: MODIFIED });
const info = (name = "a.mdb", size = 5): FileInfo => ({ name, size, modified: MODIFIED });

function renderDiagnosis(createWorker?: () => Worker) {
  const store = createAppStore();
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  return { store, ...renderHook(() => useDiagnosis(createWorker), { wrapper }) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDiagnosis", () => {
  it("schickt die Datei an den Worker und übernimmt die Diagnose", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);
    const file = database();

    act(() => result.current.scanFile(file));
    expect(result.current.scan).toEqual({ status: "reading", file: info("a.mdb"), options });
    expect(workers[0].postMessage).toHaveBeenCalledWith({ file, options });

    act(() => workers[0].reply({ report }));
    expect(result.current.scan).toEqual({ status: "ready", file: info("a.mdb"), options, report });
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  });

  it("übernimmt eine Fehlermeldung des Workers samt Befunden", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);
    const findings: Finding[] = [{ check: "header", severity: "error", title: "Kein Access-Dateikopf", detail: "Die Datei beginnt nicht wie eine Access-Datei." }];

    act(() => result.current.scanFile(database()));
    act(() => workers[0].reply({ error: "nicht lesbar", findings }));
    expect(result.current.scan).toEqual({ status: "failed", file: info("a.mdb"), options, error: "nicht lesbar", findings });
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("meldet einen abgestürzten Worker", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(database()));
    act(() => workers[0].fail());
    expect(result.current.scan).toEqual({ status: "failed", file: info("a.mdb"), options, error: WORKER_FAILED, findings: [] });
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("meldet einen Worker, der sich nicht starten lässt", () => {
    const { result } = renderDiagnosis(() => {
      throw new Error("kein Worker");
    });

    act(() => result.current.scanFile(database()));
    expect(result.current.scan).toEqual({ status: "failed", file: info("a.mdb"), options, error: WORKER_FAILED, findings: [] });
  });

  it("ignoriert Antworten eines abgelösten Workers", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(database("alt.mdb")));
    act(() => result.current.scanFile(database("neu.mdb")));
    expect(workers[0].terminate).toHaveBeenCalled();

    act(() => workers[0].reply({ report }));
    act(() => workers[0].fail());
    expect(result.current.scan).toEqual({ status: "reading", file: info("neu.mdb"), options });

    act(() => workers[1].reply({ report }));
    expect(result.current.scan).toEqual({ status: "ready", file: info("neu.mdb"), options, report });
  });

  it("weist eine ungültige Datei ab, ohne einen Worker zu starten", () => {
    const { create } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(new File([], "leer.mdb", { lastModified: MODIFIED })));
    expect(result.current.scan).toEqual({
      status: "failed",
      file: info("leer.mdb", 0),
      options,
      error: expect.stringContaining("leer"),
      findings: [],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("prüft die letzte Datei mit den aktuellen Optionen erneut", () => {
    const { create, workers } = workerFactory();
    const { result, store } = renderDiagnosis(create);
    const file = database();

    act(() => result.current.rescan());
    expect(create).not.toHaveBeenCalled();

    act(() => result.current.scanFile(file));
    act(() => workers[0].reply({ report }));
    act(() => {
      store.dispatch(rowLimitChanged(1000));
    });
    expect(result.current.options.rowLimit).toBe(1000);

    act(() => result.current.rescan());
    const changed = { ...options, rowLimit: 1000 };
    expect(workers[1].postMessage).toHaveBeenCalledWith({ file, options: changed });
    expect(result.current.scan).toEqual({ status: "reading", file: info("a.mdb"), options: changed });

    act(() => result.current.clear());
    act(() => result.current.rescan());
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("bricht beim Zurücksetzen den laufenden Worker ab", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(database()));
    act(() => result.current.clear());
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(result.current.scan).toEqual({ status: "idle" });
  });

  it("beendet den Worker beim Unmount", () => {
    const { create, workers } = workerFactory();
    const { result, unmount } = renderDiagnosis(create);

    act(() => result.current.scanFile(database()));
    unmount();
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("startet ohne eigene Fabrik den Diagnose-Worker als Modul", () => {
    const created: { url: unknown; options: unknown }[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        constructor(url: unknown, options: unknown) {
          created.push({ url, options });
        }
        postMessage(): void {}
        terminate(): void {}
      },
    );
    const { result } = renderDiagnosis();

    act(() => result.current.scanFile(database()));
    expect(result.current.scan).toEqual({ status: "reading", file: info("a.mdb"), options });
    expect(created).toHaveLength(1);
    expect(String(created[0].url)).toMatch(/\/src\/core\/diagnosis\.worker\.ts/);
    expect(created[0].options).toEqual({ type: "module" });
  });

  it("createDiagnosisWorker scheitert ohne Worker-Unterstützung", () => {
    vi.stubGlobal("Worker", undefined);
    expect(() => createDiagnosisWorker()).toThrow();
  });
});
