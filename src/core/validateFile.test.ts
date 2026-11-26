import { describe, expect, it } from "vitest";
import { validateFile } from "./validateFile";

describe("validateFile", () => {
  it("akzeptiert MDB und ACCDB unabhängig von der Großschreibung", () => {
    expect(validateFile({ name: "STOER2000.MDB", size: 4096 })).toBeNull();
    expect(validateFile({ name: "Archiv.accdb", size: 1 })).toBeNull();
  });

  it("weist andere Endungen ab", () => {
    expect(validateFile({ name: "archiv.mdb.zip", size: 4096 })).toContain("Endung");
    expect(validateFile({ name: "mdb", size: 4096 })).toContain("Endung");
  });

  it("weist leere Dateien ab", () => {
    expect(validateFile({ name: "leer.mdb", size: 0 })).toContain("leer");
  });
});
