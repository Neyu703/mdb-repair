import { beforeEach, describe, expect, it, vi } from "vitest";
import { diagnose } from "./diagnosis";
import { validateFile } from "./validateFile";

const reader = vi.hoisted(() => ({ getTableNames: vi.fn(), getTable: vi.fn() }));
vi.mock("mdb-reader", () => ({
  default: class {
    getTableNames = reader.getTableNames;
    getTable = reader.getTable;
  },
}));

beforeEach(() => vi.resetAllMocks());

describe("validateFile", () => {
  it("akzeptiert MDB und ACCDB unabhängig von der Großschreibung", () => {
    expect(validateFile({ name: "STOER2000.MDB", size: 4096 })).toBeNull();
    expect(validateFile({ name: "Archiv.accdb", size: 4096 })).toBeNull();
  });

  it("weist leere Dateien und andere Erweiterungen ab", () => {
    expect(validateFile({ name: "leer.mdb", size: 0 })).toContain("leer");
    expect(validateFile({ name: "archiv.mdb.zip", size: 4096 })).toContain("Endung");
  });
});

describe("diagnose", () => {
  it("gibt die Metadaten lesbarer Tabellen und Fehler pro Tabelle zurück", () => {
    reader.getTableNames.mockReturnValue(["Stoerung", "Archiv"]);
    reader.getTable.mockReturnValueOnce({ rowCount: 2, getColumnNames: () => ["Text", "Id"] });
    reader.getTable.mockImplementationOnce(() => { throw Error("Defekte Tabelle"); });

    expect(diagnose(new ArrayBuffer(32))).toEqual({
      incidentId: "present",
      tables: [
        { name: "Stoerung", metadata: { rows: 2, columns: ["Text", "Id"] } },
        { name: "Archiv", metadata: null },
      ],
    });
    expect(reader.getTable).toHaveBeenCalledWith("Stoerung");
  });

  it("meldet eine fehlende Spalte ID", () => {
    reader.getTableNames.mockReturnValue(["STOERUNG"]);
    reader.getTable.mockReturnValue({ rowCount: 0, getColumnNames: () => ["Text"] });
    expect(diagnose(new ArrayBuffer(32)).incidentId).toBe("missing");
  });

  it("erkennt eine nicht lesbare Struktur von STOERUNG", () => {
    reader.getTableNames.mockReturnValue(["STOERUNG"]);
    reader.getTable.mockImplementation(() => { throw Error("Defekte Tabelle"); });
    expect(diagnose(new ArrayBuffer(32)).incidentId).toBe("unreadable");
  });

  it("meldet eine fehlende Tabelle STOERUNG", () => {
    reader.getTableNames.mockReturnValue([]);
    expect(diagnose(new ArrayBuffer(32))).toEqual({ tables: [], incidentId: "no-table" });
  });

  it("lässt Fehler beim Öffnen des Tabellenkatalogs zum Aufrufer durch", () => {
    reader.getTableNames.mockImplementation(() => { throw Error("Defekter Katalog"); });
    expect(() => diagnose(new ArrayBuffer(32))).toThrow("Defekter Katalog");
  });
});
