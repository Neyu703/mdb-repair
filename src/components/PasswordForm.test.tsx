// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PasswordForm } from "./PasswordForm";

describe("PasswordForm", () => {
  it("submits only a non-empty password", async () => {
    const onSubmit = vi.fn();
    render(<PasswordForm wrong={false} onSubmit={onSubmit} />);
    const input = screen.getByLabelText("Database password");
    const button = screen.getByRole("button", { name: "Check with password" });
    expect(button).toBeDisabled();
    fireEvent.submit(input.closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.type(input, "geheim");
    await userEvent.click(button);
    expect(onSubmit).toHaveBeenCalledWith("geheim");
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it("marks a wrong password", () => {
    render(<PasswordForm wrong onSubmit={() => {}} />);
    expect(screen.getByLabelText("Database password")).toHaveAttribute("aria-invalid", "true");
  });
});
