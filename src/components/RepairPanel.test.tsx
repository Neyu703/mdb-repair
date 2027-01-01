// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PROGRAM_URLS } from "./DownloadButton";
import { RepairPanel } from "./RepairPanel";

describe("RepairPanel", () => {
  it("offers the repair program for download", () => {
    render(<RepairPanel />);
    expect(screen.getByRole("region", { name: "Repair" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Download repair program (64-bit)" });
    expect(link).toHaveAttribute("href", PROGRAM_URLS.x64);
  });

  it("shows the steps with menu and note", () => {
    render(<RepairPanel />);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/type its number/)).toBeInTheDocument();
    expect(screen.getByText(/Close Access and the program/)).toBeInTheDocument();
    expect(screen.queryByText("What a run looks like")).not.toBeInTheDocument();
  });
});
