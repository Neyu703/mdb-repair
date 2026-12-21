// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RepairPanel } from "./RepairPanel";

describe("RepairPanel", () => {
  it("offers the repair script for download", () => {
    render(<RepairPanel />);
    expect(screen.getByRole("region", { name: "Repair" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Download repair script" });
    expect(link).toHaveAttribute("href", `${import.meta.env.BASE_URL}MDB_repair.cmd`);
    expect(link).toHaveAttribute("download");
  });

  it("shows the steps with menu and note", () => {
    render(<RepairPanel />);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/= repair/)).toBeInTheDocument();
    expect(screen.getByText(/Close Access and the program/)).toBeInTheDocument();
    expect(screen.queryByText("What a run looks like")).not.toBeInTheDocument();
  });
});
