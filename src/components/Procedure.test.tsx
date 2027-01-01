// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Procedure } from "./Procedure";

describe("Procedure", () => {
  it("shows the protocol preview and two collapsed sections", () => {
    render(<Procedure />);
    expect(screen.getByRole("region", { name: "How the repair works" })).toBeInTheDocument();
    expect(screen.getByText("What a run looks like")).toBeInTheDocument();
    expect(screen.getByText("What the program does exactly").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("What can be lost").closest("details")).not.toHaveAttribute("open");
  });
});
