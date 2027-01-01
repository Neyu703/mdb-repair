import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initSync } from "../wasm/pkg/mdb_core";
import { CHECK_IDS, DEFAULT_OPTIONS } from "./report";
import type { CheckId, ExportRequest, WorkerRequest } from "./report";

const postMessage = vi.hoisted(() => {
  const post = vi.fn();
  vi.stubGlobal("self", { postMessage: post });
  return post;
});

const { UNREADABLE, handleExport, handleFile } = await import("./diagnosis.worker");

// The page fetches the module next to the script; here it comes from the disk, and init() then finds it loaded
beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/pkg/mdb_core_bg.wasm") });
});

const sample = (): Blob => new Blob([readFileSync(new URL("./__fixtures__/sample.mdb", import.meta.url))]);
const notAccess = [{ check: "header", severity: "error", title: { key: "header.foreign.title" } }];

describe("handleFile", () => {
  it("delivers the diagnosis of a readable database with all checks", async () => {
    const result = await handleFile(sample());
    expect("report" in result && result.report.verdict).toBe("rescuable");
    expect("report" in result && result.report.checks).toEqual([...CHECK_IDS]);
    expect("report" in result && result.report.lost).toEqual({ queries: 2, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 1 });
  });

  it("respects the given options", async () => {
    const enabled = Object.fromEntries(CHECK_IDS.map((id) => [id, id === "tables"])) as Record<CheckId, boolean>;
    const result = await handleFile(sample(), { enabled, rowLimit: 0 });
    expect("report" in result && result.report.checks).toEqual(["tables"]);
  });

  it("reports a file that is not an Access database, with the header finding", async () => {
    expect(await handleFile(new Blob(["not a database"]))).toMatchObject({ error: UNREADABLE, findings: notAccess });
  });

  it("reports a file whose content cannot be loaded", async () => {
    const broken = { arrayBuffer: () => Promise.reject(new Error("gone")) } as unknown as Blob;
    expect(await handleFile(broken)).toEqual({ error: UNREADABLE, findings: [] });
  });
});

const exportRequest = (file: Blob, zip = false): ExportRequest =>
  ({ kind: "export", file, fileName: "sample.mdb", tables: ["STOERUNG"], zip, delimiter: "," });

describe("handleExport", () => {
  it("writes the rows of a table", async () => {
    const result = await handleExport(exportRequest(sample()));
    expect(result).toMatchObject({ exported: { download: { name: "sample_STOERUNG.csv" }, tables: [{ rows: 3, damaged: [] }] } });
  });

  it("packs the tables into a ZIP", async () => {
    const result = await handleExport(exportRequest(sample(), true));
    expect(result).toMatchObject({ exported: { download: { name: "sample_tables.zip", type: "application/zip" } } });
  });

  it("fails for a file that cannot be opened", async () => {
    expect(await handleExport(exportRequest(new Blob(["not a database"])))).toEqual({ failed: true });
  });
});

describe("onmessage", () => {
  const onmessage = (data: WorkerRequest): Promise<void> =>
    (self.onmessage as unknown as (event: MessageEvent<WorkerRequest>) => Promise<void>)({ data } as MessageEvent<WorkerRequest>);

  it("sends the result of a message back to the page", async () => {
    await onmessage({ file: new Blob(["not a database"]), options: DEFAULT_OPTIONS });
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ error: UNREADABLE, findings: [expect.objectContaining(notAccess[0])] }));
  });

  it("reports progress per table and answers export requests", async () => {
    postMessage.mockClear();
    await onmessage({ file: sample(), options: DEFAULT_OPTIONS });
    expect(postMessage).toHaveBeenCalledWith({ progress: { done: 0, total: 3, table: "STOERUNG" } });

    await onmessage(exportRequest(sample()));
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ exported: expect.anything() }));
  });
});
