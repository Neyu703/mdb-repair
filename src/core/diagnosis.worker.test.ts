import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { CHECK_IDS, DEFAULT_OPTIONS } from "./report";
import type { CheckId, WorkerRequest } from "./report";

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

const { UNREADABLE, handleFile } = await import("./diagnosis.worker");

const sample = (): Blob => new Blob([readFileSync(new URL("./__fixtures__/sample.mdb", import.meta.url))]);
const notAccess = [{ check: "header", severity: "error", title: "Keine Access-Datei" }];

describe("handleFile", () => {
  it("liefert die Diagnose einer lesbaren Datenbank mit allen Prüfungen", async () => {
    const result = await handleFile(sample());
    expect("report" in result && result.report.verdict).toBe("rescuable");
    expect("report" in result && result.report.checks).toEqual([...CHECK_IDS]);
  });

  it("beachtet die übergebenen Optionen", async () => {
    const enabled = Object.fromEntries(CHECK_IDS.map((id) => [id, id === "tables"])) as Record<CheckId, boolean>;
    const result = await handleFile(sample(), { enabled, rowLimit: 0 });
    expect("report" in result && result.report.checks).toEqual(["tables"]);
  });

  it("meldet eine Datei, die keine Access-Datenbank ist, samt Kopfbefund", async () => {
    const result = await handleFile(new Blob(["keine Datenbank"]));
    expect(result).toMatchObject({ error: UNREADABLE, findings: notAccess });
  });

  it("meldet eine Datei, deren Inhalt sich nicht laden lässt", async () => {
    const broken = { arrayBuffer: () => Promise.reject(new Error("weg")) } as unknown as Blob;
    expect(await handleFile(broken)).toEqual({ error: UNREADABLE, findings: [] });
  });
});

describe("onmessage", () => {
  it("schickt das Ergebnis einer Nachricht an die Seite zurück", async () => {
    const onmessage = self.onmessage as unknown as (event: MessageEvent<WorkerRequest>) => Promise<void>;
    await onmessage({ data: { file: new Blob(["keine Datenbank"]), options: DEFAULT_OPTIONS } } as MessageEvent<WorkerRequest>);
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ error: UNREADABLE, findings: [expect.objectContaining(notAccess[0])] }));
  });
});
