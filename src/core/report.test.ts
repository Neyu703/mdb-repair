import { describe, expect, it } from "vitest";
import { totalLost } from "./report";

describe("totalLost", () => {
  it("adds up all lost objects", () => {
    expect(totalLost({ queries: 2, forms: 1, reports: 3, macros: 0, modules: 4, relationships: 1 })).toBe(11);
  });

  it("is 0 when nothing is lost", () => {
    expect(totalLost({ queries: 0, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 0 })).toBe(0);
  });
});
