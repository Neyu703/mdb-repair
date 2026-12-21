// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProtocolPreview, SAMPLE_RUN } from "./ProtocolPreview";

describe("ProtocolPreview", () => {
  it("shows a sample run with a caption", () => {
    const { container } = render(<ProtocolPreview />);
    expect(screen.getByText("What a run looks like")).toBeInTheDocument();
    expect(container.textContent).toContain("Verify: STOERUNG  all 3 rows identical  (0.0 s)");
    expect(container.textContent).toContain("Row count identical (3)");
    expect(container.querySelector("figure pre")).not.toBeNull();
    expect(container.querySelectorAll("pre > span")).toHaveLength(SAMPLE_RUN.length);
  });

  it("contains no local paths", () => {
    const { container } = render(<ProtocolPreview />);
    expect(container.textContent).not.toMatch(/[A-Z]:\\|\\Users\\/);
  });
});
