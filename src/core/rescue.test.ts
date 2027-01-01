import { Buffer } from "buffer";
import { strFromU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fakeReader } from "./__fixtures__/fakeReader";
import { exportRows } from "./rescue";

beforeAll(() => {
  vi.stubGlobal("Buffer", Buffer);
});

const table = { columns: ["A"], rows: [{ A: 1 }] };
const reader = fakeReader({ "a/b": table, "A_B": table, broken: { tableError: new Error("definition") } });

describe("exportRows", () => {
  it("writes one table as a CSV file", () => {
    const { download, tables } = exportRows(reader, "data.mdb", ["a/b"], ",", false);
    expect(download?.name).toBe("data_a_b.csv");
    expect(download?.type).toBe("text/csv;charset=utf-8");
    expect(strFromU8(download!.data)).toContain("A\r\n1\r\n");
    expect(tables).toEqual([{ name: "a/b", rows: 1, headerRows: 1, dropped: [], unreadable: false }]);
  });

  it("packs several tables into a ZIP without overwriting names that collide", () => {
    const { download, tables } = exportRows(reader, "data.mdb", ["a/b", "A_B", "broken"], ";", true);
    expect(download?.name).toBe("data_tables.zip");
    expect(Object.keys(unzipSync(download!.data))).toEqual(["a_b.csv", "A_B_2.csv"]);
    expect(tables[2]).toEqual({ name: "broken", rows: 0, headerRows: 0, dropped: [], unreadable: true });
  });

  it("offers no download when nothing is readable", () => {
    expect(exportRows(reader, "data.mdb", ["broken"], ",", false).download).toBeNull();
  });
});
