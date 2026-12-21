import { describe, expect, it } from "vitest";
import { CHECK_IDS } from "../report";
import { CHECKS } from ".";

describe("CHECKS", () => {
  it("contains every check exactly once, in the order of CHECK_IDS", () => {
    expect(CHECKS.map(({ id }) => id)).toEqual([...CHECK_IDS]);
  });

  it("gives every check a file part or a table part", () => {
    expect(CHECKS.every(({ run, runTable }) => run !== undefined || runTable !== undefined)).toBe(true);
  });
});
