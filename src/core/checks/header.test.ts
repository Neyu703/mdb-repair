import { describe, expect, it } from "vitest";
import { makeHeader } from "../__fixtures__/header";
import { fakeReader, sampleBytes } from "../__fixtures__/fakeReader";
import { message } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import { fileFacts, headerCheck, headerFindings, SIZE_LIMIT, SIZE_WARNING } from "./header";

const titles = (bytes: Uint8Array): string[] => headerFindings(bytes).map(({ severity, title }) => `${severity}: ${title.key}`);

/** Only the length matters for the size limits, so a fake avoids allocating 2 GB. */
function sized(bytes: Uint8Array, length: number): Uint8Array {
  return new Proxy(bytes, {
    get: (target, key) => {
      if (key === "length") return length;
      const value = Reflect.get(target, key) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

describe("headerFindings", () => {
  it("finds nothing in the sample database", () => {
    expect(headerFindings(sampleBytes())).toEqual([]);
  });

  it("reports empty and foreign files", () => {
    expect(titles(new Uint8Array(0))).toEqual(["error: header.empty.title"]);
    expect(titles(new TextEncoder().encode("Hello world, this is text."))).toEqual(["error: header.foreign.title"]);
  });

  it("reports an unknown version together with the size limit", () => {
    expect(titles(makeHeader({ version: 9 }))).toEqual(["warning: header.unknownVersion.title"]);
    expect(headerFindings(makeHeader({ version: 9 }))[0].detail).toMatchObject({ key: "header.unknownVersion.detail", values: { version: 9 } });
  });

  it("reports a file shorter than one page", () => {
    expect(titles(makeHeader({ size: 3000 }))).toEqual(["error: header.smallerThanPage.title"]);
    expect(headerFindings(makeHeader({ size: 3000 }))[0].detail).toEqual(message("header.smallerThanPage.detail", { pageSize: 4096 }));
  });

  it("reports a truncated copy of the sample database", () => {
    const truncated = sampleBytes().slice(0, 4096 * 10 + 100);
    expect(titles(truncated)).toEqual(["error: header.truncated.title"]);
    expect(headerFindings(truncated)[0].detail).toEqual(message("header.truncated.detail", { pageSize: 4096, rest: 100 }));
  });

  it("warns from 1.8 GB and reports more than 2 GB as an error", () => {
    const base = makeHeader();
    const page = (size: number): number => Math.ceil(size / 4096) * 4096;
    expect(titles(sized(base, page(SIZE_WARNING) - 4096))).toEqual([]);
    expect(titles(sized(base, page(SIZE_WARNING)))).toEqual(["warning: header.nearLimit.title"]);
    expect(titles(sized(base, SIZE_LIMIT))).toEqual(["warning: header.nearLimit.title"]);
    expect(titles(sized(base, SIZE_LIMIT + 4096))).toEqual(["error: header.overLimit.title"]);
    expect(headerFindings(sized(base, SIZE_LIMIT + 4096))[0].detail).toMatchObject({ key: "header.overLimit.detail" });
    expect(titles(sized(makeHeader({ version: 9 }), SIZE_LIMIT + 1))).toEqual(["warning: header.unknownVersion.title", "error: header.overLimit.title"]);
  });

  it("warns about passwords and encryption", () => {
    expect(titles(makeHeader({ password: "secret" }))).toEqual(["warning: header.passwordSet.title"]);
    expect(titles(makeHeader({ password: "secret", encodingKey: [9, 9, 9, 9] }))).toEqual(["warning: header.passwordSet.title", "info: header.encoded.title"]);
    expect(titles(makeHeader({ signature: "Standard ACE DB", version: 3, encodingKey: [1, 0, 0, 0] }))).toEqual(["warning: header.encrypted.title"]);
  });
});

describe("fileFacts", () => {
  it("names format, page size, size and creation date", () => {
    expect(fileFacts(sampleBytes())).toEqual({
      format: "Jet 4 (Access 2000–2003)",
      pageSize: 4096,
      size: 131072,
      creationDate: "2026-11-26T11:57:12.365Z",
      hasPassword: false,
    });
  });

  it("knows only the size of foreign files", () => {
    expect(fileFacts(new Uint8Array(5))).toEqual({ format: null, pageSize: null, size: 5, creationDate: null, hasPassword: false });
  });

  it("treats a Jet password and ACE encryption as a password", () => {
    expect(fileFacts(makeHeader({ password: "x" })).hasPassword).toBe(true);
    expect(fileFacts(makeHeader({ signature: "Standard ACE DB", version: 2, encodingKey: [1, 1, 1, 1] })).hasPassword).toBe(true);
    expect(fileFacts(makeHeader({ encodingKey: [1, 1, 1, 1] })).hasPassword).toBe(false);
  });

  it("leaves date and password open without a complete first page", () => {
    expect(fileFacts(makeHeader({ size: 100 }))).toMatchObject({ format: "Jet 4 (Access 2000–2003)", creationDate: null, hasPassword: false });
    expect(fileFacts(makeHeader({ creationDays: Number.NaN })).creationDate).toBeNull();
  });
});

describe("headerCheck", () => {
  it("checks the bytes from the context", () => {
    const output = headerCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}), options: DEFAULT_OPTIONS, tables: [] });
    expect(output?.findings.map(({ title }) => title.key)).toEqual(["header.empty.title"]);
  });
});
