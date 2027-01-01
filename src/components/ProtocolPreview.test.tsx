// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProtocolPreview, SAMPLE_RUN } from "./ProtocolPreview";

describe("ProtocolPreview", () => {
  it("shows a sample run with a caption", () => {
    const { container } = render(<ProtocolPreview />);
    expect(screen.getByText("What a run looks like")).toBeInTheDocument();
    expect(container.textContent).toContain("every one of the 3 rows in 1 tables is in the result");
    expect(container.querySelector("figure pre")).not.toBeNull();
    expect(container.querySelectorAll("pre > span")).toHaveLength(SAMPLE_RUN.length);
  });

  it("contains no local paths", () => {
    const { container } = render(<ProtocolPreview />);
    expect(container.textContent).not.toMatch(/[A-Z]:\\|\\Users\\/);
  });
});
