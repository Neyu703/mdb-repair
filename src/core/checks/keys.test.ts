import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../report";
import { column, scanOf } from "../__fixtures__/fakeReader";
import type { FakeEntry } from "../__fixtures__/fakeReader";
import { keyKind, keyStats, keysCheck } from "./keys";

const run = (entry: FakeEntry, name = "T") => keysCheck.runTable?.(scanOf(entry, {}, name), DEFAULT_OPTIONS) ?? [];
const ids = (...list: (number | null)[]) => list.map((ID) => ({ ID }));

describe("keyKind", () => {
  it("erkennt AutoWert- und Replikations-IDs", () => {
    expect(keyKind("T", column({ name: "Nr", type: "long", autoLong: true }))).toBe("auto");
    expect(keyKind("T", column({ name: "Guid", type: "repid", autoUUID: true }))).toBe("auto");
  });

  it("erkennt ganzzahlige ID-Spalten der eigenen Tabelle", () => {
    expect(keyKind("Anlage", column({ name: "id", type: "long" }))).toBe("id");
    expect(keyKind("Anlage", column({ name: "ANLAGEID", type: "integer" }))).toBe("id");
    expect(keyKind("Anlage", column({ name: "Anlage_ID", type: "bigint" }))).toBe("id");
  });

  it("ignoriert Fremdschlüssel und nicht ganzzahlige IDs", () => {
    expect(keyKind("Stoerung", column({ name: "ANLAGE_ID", type: "long" }))).toBeNull();
    expect(keyKind("T", column({ name: "ID", type: "text" }))).toBeNull();
  });
});

describe("keyStats", () => {
  it("zählt leere und doppelte Werte und nennt Beispiele", () => {
    expect(keyStats([1, 2, 2, 2, 3, null, 3, null])).toEqual({ nulls: 2, duplicates: 3, samples: ["2", "3"] });
  });

  it("nennt höchstens fünf Beispiele", () => {
    const values = [1, 2, 3, 4, 5, 6, 7].flatMap((value) => [value, value]);
    expect(keyStats(values).samples).toEqual(["1", "2", "3", "4", "5"]);
  });
});

describe("keysCheck", () => {
  it("findet nichts bei eindeutigen Schlüsseln", () => {
    expect(run({ columns: [{ name: "ID", type: "long", autoLong: true }], rows: ids(1, 2, 3) })).toEqual([]);
  });

  it("meldet doppelte AutoWerte als Fehler", () => {
    const [finding] = run({ columns: [{ name: "ID", type: "long", autoLong: true }], rows: ids(1, 2, 2) });
    expect(finding).toMatchObject({ check: "keys", severity: "error", title: "AutoWert doppelt", table: "T", column: "ID" });
    expect(finding.detail).toContain("1 Zeile wiederholt einen schon vorhandenen Wert, zum Beispiel 2.");
  });

  it("meldet doppelte IDs als Warnung und leere Schlüssel", () => {
    const findings = run({ columns: [{ name: "ID", type: "long" }], rows: ids(1, 1, 1, null) });
    expect(findings).toMatchObject([
      { severity: "warning", title: "ID doppelt" },
      { severity: "warning", title: "Leere Schlüsselwerte" },
    ]);
    expect(findings[0].detail).toContain("2 Zeilen wiederholen");
    expect(findings[1].detail).toContain("1-mal");
  });

  it("überspringt Fremdschlüssel und unlesbare Spalten", () => {
    expect(run({ columns: [{ name: "ANLAGE_ID", type: "long" }], rows: [{ ANLAGE_ID: 1 }, { ANLAGE_ID: 1 }] }, "STOERUNG")).toEqual([]);
    expect(run({ columns: [{ name: "ID", type: "long" }], rows: ids(1, 1), columnErrors: { ID: new Error("kaputt") } })).toEqual([]);
  });
});
