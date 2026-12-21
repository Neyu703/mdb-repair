import { describe, expect, it } from "vitest";
import { message } from "../message";
import { DEFAULT_OPTIONS } from "../report";
import { column, scanOf } from "../__fixtures__/fakeReader";
import type { FakeEntry } from "../__fixtures__/fakeReader";
import { keyKind, keyStats, keysCheck } from "./keys";

const run = (entry: FakeEntry, name = "T") => keysCheck.runTable?.(scanOf(entry, {}, name), DEFAULT_OPTIONS) ?? [];
const ids = (...list: (number | null)[]) => list.map((ID) => ({ ID }));

describe("keyKind", () => {
  it("recognises AutoNumber and replication IDs", () => {
    expect(keyKind("T", column({ name: "Nr", type: "long", autoLong: true }))).toBe("auto");
    expect(keyKind("T", column({ name: "Guid", type: "repid", autoUUID: true }))).toBe("auto");
  });

  it("recognises integer ID columns of the table itself", () => {
    expect(keyKind("Plant", column({ name: "id", type: "long" }))).toBe("id");
    expect(keyKind("Plant", column({ name: "PLANTID", type: "integer" }))).toBe("id");
    expect(keyKind("Plant", column({ name: "Plant_ID", type: "bigint" }))).toBe("id");
  });

  it("ignores foreign keys and non-integer IDs", () => {
    expect(keyKind("Incident", column({ name: "PLANT_ID", type: "long" }))).toBeNull();
    expect(keyKind("T", column({ name: "ID", type: "text" }))).toBeNull();
  });
});

describe("keyStats", () => {
  it("counts empty and duplicate values and names examples", () => {
    expect(keyStats([1, 2, 2, 2, 3, null, 3, null])).toEqual({ nulls: 2, duplicates: 3, samples: ["2", "3"] });
  });

  it("names at most five examples", () => {
    const values = [1, 2, 3, 4, 5, 6, 7].flatMap((value) => [value, value]);
    expect(keyStats(values).samples).toEqual(["1", "2", "3", "4", "5"]);
  });
});

describe("keysCheck", () => {
  it("finds nothing with unique keys", () => {
    expect(run({ columns: [{ name: "ID", type: "long", autoLong: true }], rows: ids(1, 2, 3) })).toEqual([]);
  });

  it("reports duplicate AutoNumbers as an error", () => {
    const [finding] = run({ columns: [{ name: "ID", type: "long", autoLong: true }], rows: ids(1, 2, 2) });
    expect(finding).toMatchObject({ check: "keys", severity: "error", title: message("keys.autoDuplicate.title"), table: "T", column: "ID" });
    expect(finding.detail).toEqual(message("keys.autoDuplicate.detail", { repeated: message("keys.repeatedRows", { count: 1, samples: "2" }) }));
  });

  it("reports duplicate IDs as a warning, and empty keys", () => {
    const findings = run({ columns: [{ name: "ID", type: "long" }], rows: ids(1, 1, 1, null) });
    expect(findings).toMatchObject([
      { severity: "warning", title: message("keys.idDuplicate.title") },
      { severity: "warning", title: message("keys.empty.title") },
    ]);
    expect(findings[0].detail.values?.repeated).toEqual(message("keys.repeatedRows", { count: 2, samples: "1" }));
    expect(findings[1].detail).toEqual(message("keys.empty.detail", { count: 1 }));
  });

  it("skips foreign keys and unreadable columns", () => {
    expect(run({ columns: [{ name: "PLANT_ID", type: "long" }], rows: [{ PLANT_ID: 1 }, { PLANT_ID: 1 }] }, "STOERUNG")).toEqual([]);
    expect(run({ columns: [{ name: "ID", type: "long" }], rows: ids(1, 1), columnErrors: { ID: new Error("broken") } })).toEqual([]);
  });
});
