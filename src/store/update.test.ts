import { describe, expect, it } from "vitest";
import { dismissed, installFailed, installing, offered, updateReducer } from "./update";

describe("update state", () => {
  it("ignores installation steps without an offer", () => {
    expect(updateReducer(undefined, installing())).toEqual({ status: "idle" });
    expect(updateReducer(undefined, installFailed())).toEqual({ status: "idle" });
  });

  it("keeps the version through the steps", () => {
    const busy = updateReducer(updateReducer(undefined, offered("2")), installing());
    expect(updateReducer(busy, installFailed())).toEqual({ status: "failed", version: "2" });
    expect(updateReducer(busy, dismissed())).toEqual({ status: "idle" });
  });
});
