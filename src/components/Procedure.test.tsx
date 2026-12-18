// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Procedure } from "./Procedure";

describe("Procedure", () => {
  it("zeigt Protokollvorschau und zwei zugeklappte Abschnitte", () => {
    render(<Procedure />);
    expect(screen.getByRole("region", { name: "So läuft die Reparatur ab" })).toBeInTheDocument();
    expect(screen.getByText("So sieht ein Lauf aus")).toBeInTheDocument();
    expect(screen.getByText("Was das Skript genau macht").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Was verloren gehen kann").closest("details")).not.toHaveAttribute("open");
  });
});
