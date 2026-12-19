// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { finding, table } from "./__fixtures__/diagnosis";
import { TablesSection } from "./TablesSection";

const tables = [
  table(),
  table({ name: "ARCHIV", columns: ["TEXT"], headerRows: 1234, readRows: 1, error: "1233 Zeilen fehlen beim Lesen" }),
  table({ name: "KUNDEN", columns: [], headerRows: 0, readRows: 0 }),
];
const findings = [finding({ table: "KUNDEN", column: "ID", title: "Doppelte ID" }), finding({ title: "Ohne Tabelle" })];

const names = (): string[] =>
  within(screen.getByRole("list", { name: "Tabellen" }))
    .getAllByRole("listitem")
    .filter((item) => item.parentElement?.getAttribute("aria-label") === "Tabellen")
    .map((item) => item.querySelector("summary span")?.textContent ?? "");

describe("TablesSection", () => {
  it("zeigt jede Tabelle mit Zeilen, Status, Spalten und eigenen Befunden", () => {
    render(<TablesSection tables={tables} findings={findings} />);
    expect(screen.getByRole("heading", { name: "3 Tabellen" })).toBeInTheDocument();
    expect(names()).toEqual(["STOERUNG", "ARCHIV", "KUNDEN"]);
    expect(screen.getByText("3 Zeilen")).toBeInTheDocument();
    expect(screen.getByText("OK")).toBeInTheDocument();
    expect(screen.getByText("2 Spalten: ID, MELDUNG")).toBeInTheDocument();
    expect(screen.getByText("1 von 1.234 Zeilen")).toBeInTheDocument();
    expect(screen.getByText("Fehler")).toBeInTheDocument();
    expect(screen.getByText("1233 Zeilen fehlen beim Lesen")).toBeInTheDocument();
    expect(screen.getByText("Spalten nicht lesbar")).toBeInTheDocument();

    const kunden = screen.getByRole("list", { name: "Befunde zu KUNDEN" });
    expect(within(kunden).getByText("Doppelte ID")).toBeInTheDocument();
    expect(within(kunden).getByText("Werte · Spalte ID")).toBeInTheDocument();
    expect(screen.getAllByText("Warnung")).toHaveLength(2);
    expect(screen.queryByText("Ohne Tabelle")).not.toBeInTheDocument();
  });

  it("sucht nach Namen und zeigt auf Wunsch nur Tabellen mit Problemen", async () => {
    render(<TablesSection tables={tables} findings={findings} />);
    await userEvent.type(screen.getByRole("searchbox", { name: "Tabelle suchen" }), " ar ");
    expect(names()).toEqual(["ARCHIV"]);

    await userEvent.clear(screen.getByRole("searchbox", { name: "Tabelle suchen" }));
    await userEvent.click(screen.getByRole("switch", { name: "Nur Tabellen mit Problemen" }));
    expect(names()).toEqual(["ARCHIV", "KUNDEN"]);

    await userEvent.type(screen.getByRole("searchbox", { name: "Tabelle suchen" }), "STOER");
    expect(screen.getByText("Keine Tabelle passt zu Suche und Filter.")).toBeInTheDocument();
  });

  it("meldet eine Datei ohne Tabellen", () => {
    render(<TablesSection tables={[]} findings={[]} />);
    expect(screen.getByRole("heading", { name: "0 Tabellen" })).toBeInTheDocument();
    expect(screen.getByText(/Die Datei enthält keine eigenen Tabellen/)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });
});
