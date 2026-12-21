import { describe, expect, it } from "vitest";
import { CHECK_IDS } from "../report";
import { CHECKS } from ".";

describe("CHECKS", () => {
  it("enthält jede Prüfung genau einmal in der Reihenfolge von CHECK_IDS", () => {
    expect(CHECKS.map(({ id }) => id)).toEqual([...CHECK_IDS]);
  });

  it("gibt jeder Prüfung einen Datei- oder Tabellenteil", () => {
    expect(CHECKS.every(({ run, runTable }) => run !== undefined || runTable !== undefined)).toBe(true);
  });
});
