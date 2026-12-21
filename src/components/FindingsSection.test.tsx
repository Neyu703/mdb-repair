// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CHECK_IDS } from "../core/report";
import { finding } from "./__fixtures__/diagnosis";
import { FindingsSection } from "./FindingsSection";

const findings = [
  finding({ severity: "info", title: "Verknüpfte Tabelle", check: "objects" }),
  finding({ severity: "error", title: "Datei ist abgeschnitten", check: "header", detail: "Es fehlen 2 Seiten." }),
  finding({ severity: "warning", title: "Doppelte ID", check: "keys", table: "KUNDEN", column: "ID" }),
  finding({ severity: "error", title: "Zeilen fehlen", check: "tables", table: "ARCHIV" }),
];

const titles = (): string[] =>
  within(screen.getByRole("list", { name: "Befunde" }))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("strong")?.textContent ?? "");

describe("FindingsSection", () => {
  it("zeigt alle Befunde, Fehler zuerst, mit Prüfung und Ort", () => {
    render(<FindingsSection findings={findings} checks={[...CHECK_IDS]} />);
    expect(titles()).toEqual(["Datei ist abgeschnitten", "Zeilen fehlen", "Doppelte ID", "Verknüpfte Tabelle"]);
    expect(screen.getByText("Es fehlen 2 Seiten.")).toBeInTheDocument();
    expect(screen.getByText("Schlüssel · Tabelle KUNDEN, Spalte ID")).toBeInTheDocument();
    expect(screen.getByText("Dateikopf")).toBeInTheDocument();
    expect(screen.getAllByText("Fehler")).toHaveLength(2);
    expect(screen.getByText("Warnung")).toBeInTheDocument();
    expect(screen.getByText("Hinweis")).toBeInTheDocument();
    expect(screen.queryByText(/Nicht geprüft/)).not.toBeInTheDocument();
  });

  it("filtert nach Schwere und zählt je Schwere", async () => {
    render(<FindingsSection findings={findings.slice(1)} checks={[...CHECK_IDS]} />);
    const filter = screen.getByRole("group", { name: "Befunde filtern" });
    expect(within(filter).getAllByRole("button").map((button) => button.textContent)).toEqual(["Alle (3)", "Fehler (2)", "Warnungen (1)", "Hinweise (0)"]);

    await userEvent.click(within(filter).getByRole("button", { name: "Warnungen (1)" }));
    expect(titles()).toEqual(["Doppelte ID"]);

    await userEvent.click(within(filter).getByRole("button", { name: "Hinweise (0)" }));
    expect(screen.getByText("Keine Befunde dieser Art.")).toBeInTheDocument();

    await userEvent.click(within(filter).getByRole("button", { name: "Alle (3)" }));
    expect(titles()).toHaveLength(3);
  });

  it("meldet, wenn nichts gefunden wurde, und nennt ausgelassene Prüfungen", () => {
    render(<FindingsSection findings={[]} checks={["header", "tables", "objects", "names", "incident"]} />);
    expect(screen.getByText("Die eingeschalteten Prüfungen fanden nichts Auffälliges.")).toBeInTheDocument();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(screen.getByText("Nicht geprüft: Spalten, Schlüssel, Werte. Einschalten unter „Prüfoptionen“.")).toBeInTheDocument();
  });
});
