// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProtocolPreview, SAMPLE_RUN } from "./ProtocolPreview";

describe("ProtocolPreview", () => {
  it("zeigt einen Beispiellauf mit Bildunterschrift", () => {
    const { container } = render(<ProtocolPreview />);
    expect(screen.getByText("So sieht ein Lauf aus")).toBeInTheDocument();
    expect(container.textContent).toContain("Prüfen: STOERUNG  alle 3 Zeilen identisch  (0,0 s)");
    expect(container.textContent).toContain("Zeilenzahl gleich (3)");
    expect(container.querySelector("figure pre")).not.toBeNull();
    expect(container.querySelectorAll("pre > span")).toHaveLength(SAMPLE_RUN.length);
  });

  it("enthält keine lokalen Pfade", () => {
    const { container } = render(<ProtocolPreview />);
    expect(container.textContent).not.toMatch(/[A-Z]:\\|\\Users\\/);
  });
});
