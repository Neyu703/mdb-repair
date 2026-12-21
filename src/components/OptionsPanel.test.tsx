// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { describe, expect, it } from "vitest";
import { createAppStore } from "../store/diagnosis";
import { selectOptions } from "../store/options";
import { OptionsPanel } from "./OptionsPanel";

function renderOptions() {
  const store = createAppStore();
  render(
    <Provider store={store}>
      <OptionsPanel />
    </Provider>,
  );
  return { store, preset: screen.getByRole("group", { name: "Preset" }) };
}

describe("OptionsPanel", () => {
  it("shows every check as a switch and marks the thorough ones", () => {
    renderOptions();
    expect(screen.getByText("Check options")).toBeInTheDocument();
    expect(screen.getByText("8 of 8 checks")).toBeInTheDocument();
    expect(screen.getAllByRole("switch")).toHaveLength(8);
    expect(screen.getByRole("switch", { name: "File header" })).toHaveAccessibleDescription("Format, page size, truncated file, 2 GB limit, password");
    expect(screen.getByRole("switch", { name: "Values" })).toHaveAccessibleDescription("Impossible dates and garbled text in text columns · thorough, takes longer on large files");
  });

  it("toggles single checks and recognises the preset", async () => {
    const { store, preset } = renderOptions();
    expect(within(preset).getByRole("button", { name: "Thorough" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByRole("switch", { name: "Names" }));
    expect(screen.getByRole("switch", { name: "Names" })).not.toBeChecked();
    expect(selectOptions(store.getState()).enabled.names).toBe(false);
    expect(screen.getByText("7 of 8 checks")).toBeInTheDocument();
    expect(within(preset).getByRole("button", { name: "Thorough" })).toHaveAttribute("aria-pressed", "false");
    expect(within(preset).getByRole("button", { name: "Quick" })).toHaveAttribute("aria-pressed", "false");
  });

  it("applies Quick and Thorough", async () => {
    const { preset } = renderOptions();

    await userEvent.click(within(preset).getByRole("button", { name: "Quick" }));
    expect(screen.getByRole("switch", { name: "Values" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Tables" })).toBeChecked();
    expect(screen.getByText("5 of 8 checks")).toBeInTheDocument();

    await userEvent.click(within(preset).getByRole("button", { name: "Thorough" }));
    expect(screen.getByRole("switch", { name: "Values" })).toBeChecked();
  });

  it("sets the row limit", async () => {
    const { store } = renderOptions();
    const select = screen.getByRole("combobox", { name: "Rows per table" });
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "All rows",
      "1,000 rows per table",
      "10,000 rows per table",
      "100,000 rows per table",
    ]);

    await userEvent.selectOptions(select, "10000");
    expect(selectOptions(store.getState()).rowLimit).toBe(10_000);
  });
});
