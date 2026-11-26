import { describe, expect, it } from "vitest";
import { totalLost } from "./report";

describe("totalLost", () => {
  it("summiert alle verlorenen Objekte", () => {
    expect(totalLost({ queries: 2, forms: 1, reports: 3, macros: 0, modules: 4, relationships: 1 })).toBe(11);
  });

  it("ergibt 0, wenn nichts verloren geht", () => {
    expect(totalLost({ queries: 0, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 0 })).toBe(0);
  });
});
