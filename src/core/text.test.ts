import { describe, expect, it } from "vitest";
import { errorText } from "./text";

describe("errorText", () => {
  it("takes the message of an error and converts anything else to text", () => {
    expect(errorText(new Error("broken"))).toBe("broken");
    expect(errorText(42)).toBe("42");
  });
});
