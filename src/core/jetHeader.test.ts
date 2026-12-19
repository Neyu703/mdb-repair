import { Buffer } from "buffer";
import MDBReader from "mdb-reader";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeHeader, withPassword } from "./__fixtures__/header";
import { sampleBytes } from "./__fixtures__/fakeReader";
import { pageSizeOf, rc4, readJetHeader } from "./jetHeader";

const ascii = (text: string): Uint8Array => Uint8Array.from([...text].map((char) => char.charCodeAt(0)));

describe("rc4", () => {
  it("entspricht dem bekannten Testvektor", () => {
    const result = rc4([...ascii("Key")], ascii("Plaintext"));
    expect(Buffer.from(result).toString("hex")).toBe("bbf316e8d940af0ad3");
  });

  it("stellt den Klartext beim zweiten Durchlauf wieder her", () => {
    const data = ascii("Standard Jet DB");
    expect(rc4([1, 2, 3], rc4([1, 2, 3], data))).toEqual(data);
  });
});

describe("pageSizeOf", () => {
  it("kennt 2 KB für Jet 3 und 4 KB für alle späteren Versionen", () => {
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

  it("liest Format, Erstelldatum und fehlendes Kennwort der Beispieldatenbank", () => {
    expect(readJetHeader(sampleBytes())).toEqual({
      kind: "access",
      engine: "jet",
      version: 1,
      format: "Jet 4 (Access 2000–2003)",
      pageSize: 4096,
      protection: { creationDate: new Date("2026-11-26T11:57:12.365Z"), passwordSet: false, encoded: false },
    });
  });

  it("erkennt ein Kennwort genauso wie mdb-reader", () => {
    const bytes = withPassword(sampleBytes(), "geheim");
    const reader = new MDBReader(Buffer.from(bytes) as ConstructorParameters<typeof MDBReader>[0]);
    expect(reader.getPassword()).toBe("geheim");
    const header = readJetHeader(bytes);
    expect(header.kind === "access" && header.protection?.passwordSet).toBe(true);
  });

  it("meldet eine leere Datei", () => {
    expect(readJetHeader(new Uint8Array(0))).toEqual({ kind: "empty" });
  });

  it("erkennt fremde Dateien an Seitentyp, Kennung und Länge", () => {
    expect(readJetHeader(ascii("keine Datenbank, nur Text mit etwas Länge"))).toEqual({ kind: "foreign" });
    const wrongPageType = makeHeader();
    wrongPageType[0] = 1;
    expect(readJetHeader(wrongPageType)).toEqual({ kind: "foreign" });
    expect(readJetHeader(makeHeader({ signature: "MSISAM Database" }))).toEqual({ kind: "foreign" });
    expect(readJetHeader(new Uint8Array(10))).toEqual({ kind: "foreign" });
  });

  it("liest Jet 3 ohne Erstelldatum und mit unverschleiertem Kennwort", () => {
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

  it("erkennt ACE mit Verschlüsselung", () => {
    const header = readJetHeader(makeHeader({ signature: "Standard ACE DB", version: 5, encodingKey: [1, 2, 3, 4] }));
    expect(header).toMatchObject({ engine: "ace", format: "ACE 16 (Access 2016)", protection: { encoded: true, passwordSet: false } });
  });

  it("liest Jet 4 mit Kennwort aus einem synthetischen Kopf", () => {
    expect(readJetHeader(makeHeader({ password: "x" }))).toMatchObject({ protection: { passwordSet: true } });
  });

  it("gibt bei einem unlesbaren Erstelldatum null zurück", () => {
    expect(readJetHeader(makeHeader({ creationDays: Number.NaN }))).toMatchObject({ protection: { creationDate: null } });
  });

  it("lässt Seitengröße und Schutz bei unbekannter Version offen", () => {
    expect(readJetHeader(makeHeader({ version: 9 }))).toEqual({ kind: "access", engine: "jet", version: 9, format: null, pageSize: null, protection: null });
  });

  it("liest den Schutz nicht, wenn die erste Seite unvollständig ist", () => {
    expect(readJetHeader(makeHeader({ size: 1000 }))).toMatchObject({ pageSize: 4096, protection: null });
  });
});
