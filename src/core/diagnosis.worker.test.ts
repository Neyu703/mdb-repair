import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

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

describe("handleFile", () => {
  it("liefert die Diagnose einer lesbaren Datenbank", async () => {
    const result = await handleFile(sample());
    expect("report" in result && result.report.verdict).toBe("rescuable");
  });

  it("meldet eine Datei, die keine Access-Datenbank ist", async () => {
    expect(await handleFile(new Blob(["keine Datenbank"]))).toEqual({ error: UNREADABLE });
  });

  it("meldet eine Datei, deren Inhalt sich nicht laden lässt", async () => {
    const broken = { arrayBuffer: () => Promise.reject(new Error("weg")) } as unknown as Blob;
    expect(await handleFile(broken)).toEqual({ error: UNREADABLE });
  });
});

describe("onmessage", () => {
  it("schickt das Ergebnis einer Nachricht an die Seite zurück", async () => {
    const onmessage = self.onmessage as unknown as (event: MessageEvent<Blob>) => Promise<void>;
    await onmessage({ data: new Blob(["keine Datenbank"]) } as MessageEvent<Blob>);
    expect(postMessage).toHaveBeenCalledWith({ error: UNREADABLE });
  });
});
