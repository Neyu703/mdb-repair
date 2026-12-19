import { describe, expect, it } from "vitest";
import { makeHeader } from "../__fixtures__/header";
import { fakeReader, sampleBytes } from "../__fixtures__/fakeReader";
import { DEFAULT_OPTIONS } from "../report";
import { fileFacts, headerCheck, headerFindings, SIZE_LIMIT, SIZE_WARNING } from "./header";

const titles = (bytes: Uint8Array): string[] => headerFindings(bytes).map(({ severity, title }) => `${severity}: ${title}`);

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
  it("findet bei der Beispieldatenbank nichts", () => {
    expect(headerFindings(sampleBytes())).toEqual([]);
  });

  it("meldet leere und fremde Dateien", () => {
    expect(titles(new Uint8Array(0))).toEqual(["error: Datei ist leer"]);
    expect(titles(new TextEncoder().encode("Hallo Welt, das ist Text."))).toEqual(["error: Keine Access-Datei"]);
  });

  it("meldet eine unbekannte Version samt Größengrenze", () => {
    expect(titles(makeHeader({ version: 9 }))).toEqual(["warning: Unbekannte Access-Version"]);
    expect(headerFindings(makeHeader({ version: 9 }))[0].detail).toContain("Versionskennung 9");
  });

  it("meldet eine Datei, die kürzer als eine Seite ist", () => {
    expect(titles(makeHeader({ size: 3000 }))).toEqual(["error: Datei ist abgeschnitten"]);
    expect(headerFindings(makeHeader({ size: 3000 }))[0].detail).toContain("kleiner als eine einzige Seite");
  });

  it("meldet eine abgeschnittene Kopie der Beispieldatenbank", () => {
    const truncated = sampleBytes().slice(0, 4096 * 10 + 100);
    expect(titles(truncated)).toEqual(["error: Datei ist abgeschnitten"]);
    expect(headerFindings(truncated)[0].detail).toContain("nur 100 Byte");
  });

  it("warnt ab 1,8 GB und meldet über 2 GB als Fehler", () => {
    const base = makeHeader();
    const page = (size: number): number => Math.ceil(size / 4096) * 4096;
    expect(titles(sized(base, page(SIZE_WARNING) - 4096))).toEqual([]);
    expect(titles(sized(base, page(SIZE_WARNING)))).toEqual(["warning: Datei nahe an 2 GB"]);
    expect(titles(sized(base, SIZE_LIMIT))).toEqual(["warning: Datei nahe an 2 GB"]);
    expect(titles(sized(base, SIZE_LIMIT + 4096))).toEqual(["error: Datei über 2 GB"]);
    expect(headerFindings(sized(base, SIZE_LIMIT + 4096))[0].detail).toContain("2 GB groß");
    expect(titles(sized(makeHeader({ version: 9 }), SIZE_LIMIT + 1))).toEqual(["warning: Unbekannte Access-Version", "error: Datei über 2 GB"]);
  });

  it("warnt vor Kennwort und Verschlüsselung", () => {
    expect(titles(makeHeader({ password: "geheim" }))).toEqual(["warning: Datenbankkennwort gesetzt"]);
    expect(titles(makeHeader({ password: "geheim", encodingKey: [9, 9, 9, 9] }))).toEqual(["warning: Datenbankkennwort gesetzt", "info: Datenbank ist kodiert"]);
    expect(titles(makeHeader({ signature: "Standard ACE DB", version: 3, encodingKey: [1, 0, 0, 0] }))).toEqual(["warning: Datenbank ist verschlüsselt"]);
  });
});

describe("fileFacts", () => {
  it("nennt Format, Seitengröße, Größe und Erstelldatum", () => {
    expect(fileFacts(sampleBytes())).toEqual({
      format: "Jet 4 (Access 2000–2003)",
      pageSize: 4096,
      size: 131072,
      creationDate: "2026-11-26T11:57:12.365Z",
      hasPassword: false,
    });
  });

  it("kennt bei fremden Dateien nur die Größe", () => {
    expect(fileFacts(new Uint8Array(5))).toEqual({ format: null, pageSize: null, size: 5, creationDate: null, hasPassword: false });
  });

  it("meldet ein Kennwort bei Jet und eine Verschlüsselung bei ACE als Kennwort", () => {
    expect(fileFacts(makeHeader({ password: "x" })).hasPassword).toBe(true);
    expect(fileFacts(makeHeader({ signature: "Standard ACE DB", version: 2, encodingKey: [1, 1, 1, 1] })).hasPassword).toBe(true);
    expect(fileFacts(makeHeader({ encodingKey: [1, 1, 1, 1] })).hasPassword).toBe(false);
  });

  it("lässt Datum und Kennwort ohne vollständige erste Seite offen", () => {
    expect(fileFacts(makeHeader({ size: 100 }))).toMatchObject({ format: "Jet 4 (Access 2000–2003)", creationDate: null, hasPassword: false });
    expect(fileFacts(makeHeader({ creationDays: Number.NaN })).creationDate).toBeNull();
  });
});

describe("headerCheck", () => {
  it("prüft die Bytes aus dem Kontext", () => {
    const output = headerCheck.run?.({ bytes: new Uint8Array(0), reader: fakeReader({}), options: DEFAULT_OPTIONS, tables: [] });
    expect(output?.findings.map(({ title }) => title)).toEqual(["Datei ist leer"]);
  });
});
