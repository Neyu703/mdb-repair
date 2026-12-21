import { describe, expect, it } from "vitest";
import { message } from "./message";
import { validateFile } from "./validateFile";

describe("validateFile", () => {
  it("accepts MDB and ACCDB regardless of case", () => {
    expect(validateFile({ name: "STOER2000.MDB", size: 4096 })).toBeNull();
    expect(validateFile({ name: "Archive.accdb", size: 1 })).toBeNull();
  });

  it("rejects other extensions", () => {
    expect(validateFile({ name: "archive.mdb.zip", size: 4096 })).toEqual(message("validate.extension"));
    expect(validateFile({ name: "mdb", size: 4096 })).toEqual(message("validate.extension"));
  });

  it("rejects empty files", () => {
    expect(validateFile({ name: "empty.mdb", size: 0 })).toEqual(message("validate.empty"));
  });
});
