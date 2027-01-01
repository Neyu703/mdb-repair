import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { makeHeader } from "./__fixtures__/header";
import { CHECK_IDS, DEFAULT_OPTIONS } from "./report";
import type { CheckId, ExportRequest, WorkerRequest } from "./report";

const postMessage = vi.hoisted(() => {
  const post = vi.fn();
  vi.stubGlobal("self", { postMessage: post });
  return post;
});

// The real module also swaps Node's process for the browser shim, which would break the test runner;
// browserGlobals.test.ts covers it. mdb-reader's browser build needs the Buffer polyfill as global.
vi.mock("./browserGlobals", async () => {
  const { Buffer } = await import("buffer");
  vi.stubGlobal("Buffer", Buffer);
  return {};
});

// Every call goes through to the real reader unless a test overrides one
const openSpy = vi.hoisted(() => vi.fn());
vi.mock("mdb-reader", async (importOriginal) => {
  const { default: Reader } = await importOriginal<{ default: new (...args: unknown[]) => object }>();
  openSpy.mockImplementation(() => undefined);
  return {
    default: function MockReader(...args: unknown[]) {
      openSpy();
      return new Reader(...args);
    },
  };
});

const { ENCRYPTION_UNSUPPORTED, PASSWORD_NEEDED, PASSWORD_WRONG, UNREADABLE, handleExport, handleFile } = await import("./diagnosis.worker");

const sample = (): Blob => new Blob([readFileSync(new URL("./__fixtures__/sample.mdb", import.meta.url))]);
const notAccess = [{ check: "header", severity: "error", title: { key: "header.foreign.title" } }];

describe("handleFile", () => {
  it("delivers the diagnosis of a readable database with all checks", async () => {
    const result = await handleFile(sample());
    expect("report" in result && result.report.verdict).toBe("rescuable");
    expect("report" in result && result.report.checks).toEqual([...CHECK_IDS]);
  });

  it("respects the given options", async () => {
    const enabled = Object.fromEntries(CHECK_IDS.map((id) => [id, id === "tables"])) as Record<CheckId, boolean>;
    const result = await handleFile(sample(), { enabled, rowLimit: 0 });
    expect("report" in result && result.report.checks).toEqual(["tables"]);
  });

  it("reports a file that is not an Access database, with the header finding", async () => {
    const result = await handleFile(new Blob(["not a database"]));
    expect(result).toMatchObject({ error: UNREADABLE, findings: notAccess });
  });

  it("asks for the password of an encrypted database and tells when it is wrong", async () => {
    // A synthetic ACE header with the encryption key set and an agile descriptor mdb-reader cannot get past
    const bytes = makeHeader({ signature: "Standard ACE DB", version: 2, encodingKey: [1, 2, 3, 4] });
    vi.mocked(openSpy).mockImplementationOnce(() => {
      throw new Error("Wrong password");
    });
    expect(await handleFile(new Blob([new Uint8Array(bytes)]))).toMatchObject({ error: PASSWORD_NEEDED, password: "needed" });
    vi.mocked(openSpy).mockImplementationOnce(() => {
      throw new Error("Wrong password");
    });
    expect(await handleFile(new Blob([new Uint8Array(bytes)]), DEFAULT_OPTIONS, "no")).toMatchObject({ error: PASSWORD_WRONG, password: "wrong" });
  });

  it("reports an encryption it cannot read instead of damage", async () => {
    const bytes = makeHeader({ signature: "Standard ACE DB", version: 2, encodingKey: [1, 2, 3, 4] });
    vi.mocked(openSpy).mockImplementationOnce(() => {
      throw new Error("Not implemented yet");
    });
    const result = await handleFile(new Blob([new Uint8Array(bytes)]));
    expect(result).toMatchObject({ error: ENCRYPTION_UNSUPPORTED });
    expect(result).not.toHaveProperty("password");
  });

  it("reports a file whose content cannot be loaded", async () => {
    const broken = { arrayBuffer: () => Promise.reject(new Error("gone")) } as unknown as Blob;
    expect(await handleFile(broken)).toEqual({ error: UNREADABLE, findings: [] });
  });
});

const exportRequest = (file: Blob): ExportRequest =>
  ({ kind: "export", file, fileName: "sample.mdb", tables: ["STOERUNG"], zip: false, delimiter: "," });

describe("handleExport", () => {
  it("writes the rows of a table", async () => {
    const result = await handleExport(exportRequest(sample()));
    expect(result).toMatchObject({ exported: { download: { name: "sample_STOERUNG.csv" }, tables: [{ rows: 3 }] } });
  });

  it("fails for a file that cannot be opened", async () => {
    expect(await handleExport(exportRequest(new Blob(["not a database"])))).toEqual({ failed: true });
  });
});

describe("onmessage", () => {
  it("sends the result of a message back to the page", async () => {
    const onmessage = self.onmessage as unknown as (event: MessageEvent<WorkerRequest>) => Promise<void>;
    await onmessage({ data: { file: new Blob(["not a database"]), options: DEFAULT_OPTIONS } } as MessageEvent<WorkerRequest>);
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ error: UNREADABLE, findings: [expect.objectContaining(notAccess[0])] }));
  });

  it("reports progress per table and answers export requests", async () => {
    const onmessage = self.onmessage as unknown as (event: MessageEvent<WorkerRequest>) => Promise<void>;
    postMessage.mockClear();
    await onmessage({ data: { file: sample(), options: DEFAULT_OPTIONS } } as MessageEvent<WorkerRequest>);
    expect(postMessage).toHaveBeenCalledWith({ progress: { done: 0, total: 3, table: "STOERUNG" } });

    await onmessage({ data: exportRequest(sample()) } as MessageEvent<WorkerRequest>);
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ exported: expect.anything() }));
  });
});
