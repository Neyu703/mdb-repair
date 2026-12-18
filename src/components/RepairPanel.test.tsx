// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RepairPanel } from "./RepairPanel";

describe("RepairPanel", () => {
  it("bietet das Reparaturskript zum Herunterladen an", () => {
    render(<RepairPanel />);
    expect(screen.getByRole("region", { name: "Reparieren" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Reparaturskript herunterladen" });
    expect(link).toHaveAttribute("href", `${import.meta.env.BASE_URL}MDB_reparieren.cmd`);
    expect(link).toHaveAttribute("download");
  });

  it("zeigt die Schritte mit Menü und Hinweis", () => {
    render(<RepairPanel />);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/= reparieren/)).toBeInTheDocument();
    expect(screen.getByText(/Schließe vorher Access/)).toBeInTheDocument();
    expect(screen.queryByText("So sieht ein Lauf aus")).not.toBeInTheDocument();
  });
});
