import { Buffer } from "buffer";
import MDBReader from "mdb-reader";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeHeader, withPassword } from "./__fixtures__/header";
import { sampleBytes } from "./__fixtures__/fakeReader";
import { pageSizeOf, rc4, readJetHeader } from "./jetHeader";

const ascii = (text: string): Uint8Array => Uint8Array.from([...text].map((char) => char.charCodeAt(0)));

describe("rc4", () => {
  it("matches the known test vector", () => {
    const result = rc4([...ascii("Key")], ascii("Plaintext"));
    expect(Buffer.from(result).toString("hex")).toBe("bbf316e8d940af0ad3");
  });

  it("restores the plaintext on the second pass", () => {
    const data = ascii("Standard Jet DB");
    expect(rc4([1, 2, 3], rc4([1, 2, 3], data))).toEqual(data);
  });
});

describe("pageSizeOf", () => {
  it("knows 2 KB for Jet 3 and 4 KB for all later versions", () => {
    expect(pageSizeOf(0)).toBe(2048);
    expect(pageSizeOf(1)).toBe(4096);
    expect(pageSizeOf(5)).toBe(4096);
  });
});

describe("readJetHeader", () => {
  beforeAll(() => {
    vi.stubGlobal("Buffer", Buffer);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("reads format, creation date and missing password of the sample database", () => {
    expect(readJetHeader(sampleBytes())).toEqual({
      kind: "access",
      engine: "jet",
      version: 1,
      format: "Jet 4 (Access 2000–2003)",
      pageSize: 4096,
      protection: { creationDate: new Date("2026-11-26T11:57:12.365Z"), passwordSet: false, encoded: false },
    });
  });

  it("recognises a password the same way as mdb-reader", () => {
    const bytes = withPassword(sampleBytes(), "geheim");
    const reader = new MDBReader(Buffer.from(bytes) as ConstructorParameters<typeof MDBReader>[0]);
    expect(reader.getPassword()).toBe("geheim");
    const header = readJetHeader(bytes);
    expect(header.kind === "access" && header.protection?.passwordSet).toBe(true);
  });

  it("reports an empty file", () => {
    expect(readJetHeader(new Uint8Array(0))).toEqual({ kind: "empty" });
  });

  it("recognises foreign files by page type, signature and length", () => {
    expect(readJetHeader(ascii("not a database, only text with some length"))).toEqual({ kind: "foreign" });
    const wrongPageType = makeHeader();
    wrongPageType[0] = 1;
    expect(readJetHeader(wrongPageType)).toEqual({ kind: "foreign" });
    expect(readJetHeader(makeHeader({ signature: "MSISAM Database" }))).toEqual({ kind: "foreign" });
    expect(readJetHeader(new Uint8Array(10))).toEqual({ kind: "foreign" });
  });

  it("reads Jet 3 without creation date and with an unscrambled password", () => {
    const header = readJetHeader(makeHeader({ version: 0, size: 2048, password: "abc" }));
    expect(header).toEqual({
      kind: "access",
      engine: "jet",
      version: 0,
      format: "Jet 3 (Access 97)",
      pageSize: 2048,
      protection: { creationDate: null, passwordSet: true, encoded: false },
    });
    expect(readJetHeader(makeHeader({ version: 0, size: 2048 }))).toMatchObject({ protection: { passwordSet: false } });
  });

  it("recognises ACE with encryption", () => {
    const header = readJetHeader(makeHeader({ signature: "Standard ACE DB", version: 5, encodingKey: [1, 2, 3, 4] }));
    expect(header).toMatchObject({ engine: "ace", format: "ACE 16 (Access 2016)", protection: { encoded: true, passwordSet: false } });
  });

  it("reads Jet 4 with a password from a synthetic header", () => {
    expect(readJetHeader(makeHeader({ password: "x" }))).toMatchObject({ protection: { passwordSet: true } });
  });

  it("returns null for an unreadable creation date", () => {
    expect(readJetHeader(makeHeader({ creationDays: Number.NaN }))).toMatchObject({ protection: { creationDate: null } });
  });

  it("leaves page size and protection open for an unknown version", () => {
    expect(readJetHeader(makeHeader({ version: 9 }))).toEqual({ kind: "access", engine: "jet", version: 9, format: null, pageSize: null, protection: null });
  });

  it("does not read the protection when the first page is incomplete", () => {
    expect(readJetHeader(makeHeader({ size: 1000 }))).toMatchObject({ pageSize: 4096, protection: null });
  });
});
