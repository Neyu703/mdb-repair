// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { describe, expect, it } from "vitest";
import { createAppStore } from "../store/diagnosis";
import { selectOptions } from "../store/options";
import { DEEP_NOTE, OptionsPanel } from "./OptionsPanel";

function renderOptions() {
  const store = createAppStore();
  render(
    <Provider store={store}>
      <OptionsPanel />
    </Provider>,
  );
  return { store, preset: screen.getByRole("group", { name: "Voreinstellung" }) };
}

describe("OptionsPanel", () => {
  it("zeigt jede Prüfung als Schalter und markiert die gründlichen", () => {
    renderOptions();
    expect(screen.getByText("Prüfoptionen")).toBeInTheDocument();
    expect(screen.getByText("8 von 8 Prüfungen")).toBeInTheDocument();
    expect(screen.getAllByRole("switch")).toHaveLength(8);
    expect(screen.getByRole("switch", { name: "Dateikopf" })).toHaveAccessibleDescription("Format, Seitengröße, abgeschnittene Datei, 2-GB-Grenze, Kennwort");
    expect(screen.getByRole("switch", { name: "Werte" })).toHaveAccessibleDescription(`Unmögliche Datumswerte und Zeichensalat in Textspalten · ${DEEP_NOTE}`);
  });

  it("schaltet einzelne Prüfungen und erkennt die Voreinstellung", async () => {
    const { store, preset } = renderOptions();
    expect(within(preset).getByRole("button", { name: "Gründlich" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByRole("switch", { name: "Namen" }));
    expect(screen.getByRole("switch", { name: "Namen" })).not.toBeChecked();
    expect(selectOptions(store.getState()).enabled.names).toBe(false);
    expect(screen.getByText("7 von 8 Prüfungen")).toBeInTheDocument();
    expect(within(preset).getByRole("button", { name: "Gründlich" })).toHaveAttribute("aria-pressed", "false");
    expect(within(preset).getByRole("button", { name: "Schnell" })).toHaveAttribute("aria-pressed", "false");
  });

  it("wendet Schnell und Gründlich an", async () => {
    const { preset } = renderOptions();

    await userEvent.click(within(preset).getByRole("button", { name: "Schnell" }));
    expect(screen.getByRole("switch", { name: "Werte" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Tabellen" })).toBeChecked();
    expect(screen.getByText("5 von 8 Prüfungen")).toBeInTheDocument();

    await userEvent.click(within(preset).getByRole("button", { name: "Gründlich" }));
    expect(screen.getByRole("switch", { name: "Werte" })).toBeChecked();
  });

  it("stellt das Zeilenlimit ein", async () => {
    const { store } = renderOptions();
    const select = screen.getByRole("combobox", { name: "Zeilen je Tabelle" });
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Alle Zeilen",
      "1.000 Zeilen je Tabelle",
      "10.000 Zeilen je Tabelle",
      "100.000 Zeilen je Tabelle",
    ]);

    await userEvent.selectOptions(select, "10000");
    expect(selectOptions(store.getState()).rowLimit).toBe(10_000);
  });
});
