import { afterEach, describe, expect, it, vi } from "vitest";
import { Buffer } from "buffer";
import browserProcess from "process/browser";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browserGlobals", () => {
  it("stellt Buffer und process als Globals bereit", async () => {
    // Stub first so unstubAllGlobals restores Node's own globals right afterwards
    vi.stubGlobal("Buffer", undefined);
    vi.stubGlobal("process", globalThis.process);
    await import("./browserGlobals");
    const globals = globalThis as unknown as { Buffer: unknown; process: unknown };
    const actual = { Buffer: globals.Buffer, process: globals.process };
    vi.unstubAllGlobals();
    expect(actual.Buffer).toBe(Buffer);
    expect(actual.process).toBe(browserProcess);
  });
});
