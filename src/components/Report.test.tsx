// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Diagnosis, LostObjects, TableReport } from "../core/report";
import { Report } from "./Report";

const nothingLost: LostObjects = { queries: 0, forms: 0, reports: 0, macros: 0, modules: 0, relationships: 0 };
const table = (overrides: Partial<TableReport> = {}): TableReport => ({
  name: "STOERUNG",
  columns: ["ID", "MELDUNG"],
  headerRows: 3,
  readRows: 3,
  error: null,
  ...overrides,
});
const diagnosis = (overrides: Partial<Diagnosis> = {}): Diagnosis => ({
  verdict: "rescuable",
  tables: [table()],
  lost: nothingLost,
  incidentTable: "with-id",
  ...overrides,
});

describe("Report", () => {
  it("zeigt eine lesbare Datenbank ohne Verluste", () => {
    render(<Report report={diagnosis()} />);
    expect(screen.getByText("Rettbar")).toBeInTheDocument();
    expect(screen.getByText(/Alle Tabellen ließen sich vollständig lesen/)).toBeInTheDocument();
    expect(screen.getByText(/Bei der Reparatur geht nichts verloren/)).toBeInTheDocument();
    expect(screen.getByText(/Tabelle STOERUNG erkannt: Meldet Access/)).toBeInTheDocument();
    expect(screen.getByText("So reparierst du die Datei")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reparaturskript herunterladen" })).toHaveAttribute("download");
    expect(screen.getByRole("heading", { name: "1 Tabelle" })).toBeInTheDocument();
    expect(screen.getByText("3 Zeilen")).toBeInTheDocument();
    expect(screen.getByText("OK")).toBeInTheDocument();
    expect(screen.getByText("2 Spalten: ID, MELDUNG")).toBeInTheDocument();
  });

  it("zeigt eine beschädigte Tabelle mit gelesenen und erwarteten Zeilen", () => {
    const broken = table({ name: "ARCHIV", columns: ["TEXT"], headerRows: 1234, readRows: 1, error: "1233 Zeilen fehlen beim Lesen" });
    render(<Report report={diagnosis({ verdict: "damaged", tables: [table(), broken] })} />);
    expect(screen.getByText("Beschädigt")).toBeInTheDocument();
    expect(screen.getByText(/Vorher eine Sicherungskopie suchen/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2 Tabellen" })).toBeInTheDocument();
    expect(screen.getByText("1 von 1.234 Zeilen")).toBeInTheDocument();
    expect(screen.getByText("Fehler")).toBeInTheDocument();
    expect(screen.getByText("1233 Zeilen fehlen beim Lesen")).toBeInTheDocument();
    expect(screen.getByText("1 Spalte: TEXT")).toBeInTheDocument();
  });

  it("meldet nicht lesbare Spalten", () => {
    render(<Report report={diagnosis({ tables: [table({ columns: [], headerRows: 0, readRows: 0, error: "defekt" })] })} />);
    expect(screen.getByText("Spalten nicht lesbar")).toBeInTheDocument();
    expect(screen.getByText("0 von 0 Zeilen")).toBeInTheDocument();
  });

  it("zählt die verlorenen Objekte in Ein- und Mehrzahl auf", () => {
    const lost: LostObjects = { queries: 2, forms: 1, reports: 3, macros: 1, modules: 2, relationships: 1 };
    render(<Report report={diagnosis({ lost })} />);
    expect(screen.getByText("Geht verloren")).toBeInTheDocument();
    expect(
      screen.getByText(/Nicht übernommen werden: 2 Abfragen, 1 Formular, 3 Berichte, 1 Makro, 2 VBA-Module, 1 Beziehung\./),
    ).toBeInTheDocument();
  });

  it("lässt Objektarten ohne Verlust weg", () => {
    render(<Report report={diagnosis({ lost: { ...nothingLost, forms: 2, macros: 3, modules: 1, reports: 1 } })} />);
    expect(screen.getByText(/Nicht übernommen werden: 2 Formulare, 1 Bericht, 3 Makros, 1 VBA-Modul\./)).toBeInTheDocument();
  });

  it("meldet ein nicht lesbares Objektverzeichnis", () => {
    render(<Report report={diagnosis({ lost: null })} />);
    expect(screen.getByText(/Das Objektverzeichnis ist nicht lesbar/)).toBeInTheDocument();
  });

  it("weist auf STOERUNG ohne Spalte ID hin", () => {
    render(<Report report={diagnosis({ incidentTable: "without-id" })} />);
    expect(screen.getByText(/Tabelle STOERUNG erkannt, aber ohne Spalte ID/)).toBeInTheDocument();
  });

  it("zeigt ohne STOERUNG keinen Hinweis und ohne Tabellen eine Meldung", () => {
    render(<Report report={diagnosis({ incidentTable: "absent", tables: [] })} />);
    expect(screen.queryByText(/STOERUNG/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "0 Tabellen" })).toBeInTheDocument();
    expect(screen.getByText(/Die Datei enthält keine eigenen Tabellen/)).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByText("So reparierst du die Datei")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
