import { Buffer } from "buffer";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fakeReader } from "./__fixtures__/fakeReader";
import { rescueTable, toCsv } from "./csv";

beforeAll(() => {
  vi.stubGlobal("Buffer", Buffer);
});

const rows = [{ A: 1, B: "x" }, { A: 2, B: "y" }, { A: 3, B: "z" }];
const rescue = (entry: Parameters<typeof fakeReader>[0][string]) => rescueTable(fakeReader({ T: entry }), "T");

describe("rescueTable", () => {
  it("reads a healthy table completely", () => {
    expect(rescue({ columns: ["A", "B"], rows })).toEqual({ name: "T", columns: ["A", "B"], rows, headerRows: 3, dropped: [] });
  });

  it("leaves out a column that cannot be read", () => {
    const result = rescue({ columns: ["A", "B"], rows, columnErrors: { B: new Error("memo") } });
    expect(result).toMatchObject({ columns: ["A"], dropped: ["B"], rows: [{ A: 1 }, { A: 2 }, { A: 3 }] });
  });

  it("keeps the rows before the first damaged spot", () => {
    const result = rescue({ columns: ["A"], rows, lateColumnErrors: { A: { row: 2, error: new Error("page") } } });
    expect(result).toMatchObject({ columns: ["A"], dropped: [] });
    expect(result?.rows).toHaveLength(2);
  });

  it("keeps the columns when no row can be read at all", () => {
    expect(rescue({ columns: ["A"], rows, dataError: new Error("gone") })).toMatchObject({ columns: ["A"], rows: [], dropped: [] });
  });

  it("gives up without a table definition", () => {
    expect(rescue({ tableError: new Error("definition") })).toBeNull();
  });
});

describe("toCsv", () => {
  it("writes every kind of value with a byte order mark", () => {
    const row = {
      a: null,
      b: new Date(Date.UTC(2024, 0, 2, 3, 4, 5)),
      c: true,
      d: false,
      e: new Uint8Array([1, 2, 3]),
      f: [1, 2],
      g: 12.5,
      h: new Date(Number.NaN),
    };
    const csv = toCsv({ columns: [...Object.keys(row), "missing"], rows: [row as never] }, ",");
    expect(csv).toBe('\ufeffa,b,c,d,e,f,g,h,missing\r\n,2024-01-02 03:04:05,TRUE,FALSE,AQID,"[1,2]",12.5,,\r\n');
  });

  it("quotes the delimiter, quotes and line breaks", () => {
    const csv = toCsv({ columns: ["a;b", "c,d"], rows: [{ "a;b": 'say "hi"', "c,d": "1\n2" }] }, ";");
    expect(csv).toBe('\ufeff"a;b";c,d\r\n"say ""hi""";"1\n2"\r\n');
  });
});
