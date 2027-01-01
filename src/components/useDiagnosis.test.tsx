// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { message } from "../core/message";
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
const database = (name = "a.mdb"): File => new File(["data"], name, { lastModified: MODIFIED });
const info = (name = "a.mdb", size = 4): FileInfo => ({ name, size, modified: MODIFIED });

function renderDiagnosis(createWorker?: () => Worker) {
  const store = createAppStore();
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  return { store, ...renderHook(() => useDiagnosis(createWorker), { wrapper }) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDiagnosis", () => {
  it("sends the file to the worker and takes over the diagnosis", () => {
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

  it("takes over an error message of the worker with its findings", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);
    const findings: Finding[] = [{ check: "header", severity: "error", title: message("header.foreign.title"), detail: message("header.foreign.detail") }];

    act(() => result.current.scanFile(database()));
    act(() => workers[0].reply({ error: message("worker.unreadable"), findings }));
    expect(result.current.scan).toEqual({ status: "failed", file: info("a.mdb"), options, error: message("worker.unreadable"), findings });
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("keeps the password for a rescan and does nothing without a file", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);
    const file = database();

    act(() => result.current.unlock("geheim"));
    act(() => result.current.rescan());
    expect(workers).toHaveLength(0);
    expect(result.current.source()).toBeNull();

    act(() => result.current.scanFile(file));
    act(() => result.current.unlock("geheim"));
    act(() => result.current.rescan());
    expect(workers[2].postMessage).toHaveBeenCalledWith({ file, options, password: "geheim" });
    expect(result.current.source()).toEqual({ file, password: "geheim" });

    act(() => result.current.clear());
    expect(result.current.source()).toBeNull();
  });

  it("reports a crashed worker", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(database()));
    act(() => workers[0].fail());
    expect(result.current.scan).toEqual({ status: "failed", file: info("a.mdb"), options, error: WORKER_FAILED, findings: [] });
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("reports a worker that cannot be started", () => {
    const { result } = renderDiagnosis(() => {
      throw new Error("no worker");
    });

    act(() => result.current.scanFile(database()));
    expect(result.current.scan).toEqual({ status: "failed", file: info("a.mdb"), options, error: WORKER_FAILED, findings: [] });
  });

  it("ignores replies of a superseded worker", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(database("old.mdb")));
    act(() => result.current.scanFile(database("new.mdb")));
    expect(workers[0].terminate).toHaveBeenCalled();

    act(() => workers[0].reply({ report }));
    act(() => workers[0].fail());
    expect(result.current.scan).toEqual({ status: "reading", file: info("new.mdb"), options });

    act(() => workers[1].reply({ report }));
    expect(result.current.scan).toEqual({ status: "ready", file: info("new.mdb"), options, report });
  });

  it("rejects an invalid file without starting a worker", () => {
    const { create } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(new File([], "empty.mdb", { lastModified: MODIFIED })));
    expect(result.current.scan).toEqual({
      status: "failed",
      file: info("empty.mdb", 0),
      options,
      error: message("validate.empty"),
      findings: [],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("checks the last file again with the current options", () => {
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

  it("cancels the running worker on reset", () => {
    const { create, workers } = workerFactory();
    const { result } = renderDiagnosis(create);

    act(() => result.current.scanFile(database()));
    act(() => result.current.clear());
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(result.current.scan).toEqual({ status: "idle" });
  });

  it("terminates the worker on unmount", () => {
    const { create, workers } = workerFactory();
    const { result, unmount } = renderDiagnosis(create);

    act(() => result.current.scanFile(database()));
    unmount();
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("starts the diagnosis worker as a module without its own factory", () => {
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

  it("createDiagnosisWorker fails without worker support", () => {
    vi.stubGlobal("Worker", undefined);
    expect(() => createDiagnosisWorker()).toThrow();
  });
});
