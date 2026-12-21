// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Diagnosis, LostObjects } from "../core/report";
import { diagnosis, facts, fileInfo, finding, nothingLost, options, table } from "./__fixtures__/diagnosis";
import { KEEPS_EVERYTHING, Report } from "./Report";

const renderReport = (report: Diagnosis) => render(<Report file={fileInfo()} options={options()} report={report} />);

describe("Report", () => {
  it("zeigt eine lesbare Datenbank ohne Verluste", () => {
    renderReport(diagnosis());
    expect(screen.getByText("Rettbar")).toBeInTheDocument();
    expect(screen.getByText(/Die Prüfung fand keine Fehler/)).toBeInTheDocument();
    expect(within(screen.getByLabelText("Dateikopf")).getByText("Jet 4 (Access 2000–2003)")).toBeInTheDocument();
    expect(screen.getByText(KEEPS_EVERYTHING)).toBeInTheDocument();
    expect(screen.getByText(/Die Datei enthält keine Abfragen, Formulare, Berichte, Makros, VBA-Module oder Beziehungen/)).toBeInTheDocument();
    expect(screen.queryByText("Notfallweg")).not.toBeInTheDocument();
    expect(screen.getByText(/Tabelle STOERUNG erkannt: Meldet Access/)).toBeInTheDocument();
    expect(screen.getByText("So reparierst du die Datei")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Zum Bereich „Reparieren“" })).toHaveAttribute("href", "#repair");
    expect(screen.queryByRole("link", { name: "Reparaturskript herunterladen" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Befunde" })).toBeInTheDocument();
    expect(screen.getByText(/„2 = nur prüfen“ zusätzlich Indizes/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "1 Tabelle" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Bericht exportieren" })).toBeInTheDocument();
  });

  it("urteilt ohne Tabellenprüfung nicht über die Rettbarkeit", () => {
    renderReport(diagnosis({ verdict: "unchecked", checks: ["names"] }));
    expect(screen.getByText("Nicht geprüft")).toBeInTheDocument();
    expect(screen.queryByText("Rettbar")).not.toBeInTheDocument();
    expect(screen.getByText(/Die Tabellenprüfung einschalten und erneut prüfen/)).toBeInTheDocument();
  });

  it("zeigt eine beschädigte Datei", () => {
    renderReport(diagnosis({ verdict: "damaged", findings: [finding({ severity: "error" })] }));
    expect(screen.getByText("Beschädigt")).toBeInTheDocument();
    expect(screen.getByText(/Vorher eine Sicherungskopie suchen/)).toBeInTheDocument();
  });

  it("zählt den Inhalt auf und nennt, was nur der Notfallweg verliert", () => {
    const lost: LostObjects = { queries: 2, forms: 1, reports: 3, macros: 1, modules: 2, relationships: 1 };
    renderReport(diagnosis({ lost }));
    expect(screen.getByText("In der Datei: 2 Abfragen, 1 Formular, 3 Berichte, 1 Makro, 2 VBA-Module, 1 Beziehung.")).toBeInTheDocument();
    expect(screen.getByText("Notfallweg")).toBeInTheDocument();
    expect(screen.getByText(/Dann fehlen: 1 Formular, 3 Berichte, 1 Makro, 2 VBA-Module\./)).toBeInTheDocument();
  });

  it("zeigt keinen Notfallweg, wenn nur Abfragen und Beziehungen vorhanden sind", () => {
    renderReport(diagnosis({ lost: { ...nothingLost, queries: 1, relationships: 2 } }));
    expect(screen.getByText("In der Datei: 1 Abfrage, 2 Beziehungen.")).toBeInTheDocument();
    expect(screen.queryByText("Notfallweg")).not.toBeInTheDocument();
  });

  it("meldet ein nicht lesbares Objektverzeichnis", () => {
    renderReport(diagnosis({ lost: null }));
    expect(screen.getByText(/Das Objektverzeichnis ist nicht lesbar/)).toBeInTheDocument();
    expect(screen.queryByText("Notfallweg")).not.toBeInTheDocument();
  });

  it("sagt ohne Objektprüfung nichts über das Objektverzeichnis", () => {
    renderReport(diagnosis({ lost: null, checks: ["header", "tables"] }));
    expect(screen.getByText(KEEPS_EVERYTHING)).toBeInTheDocument();
    expect(screen.queryByText(/Objektverzeichnis/)).not.toBeInTheDocument();
    expect(screen.getByText(/Nicht geprüft: Spalten, Schlüssel, Werte, Objekte, Namen, Störungsprogramm\./)).toBeInTheDocument();
  });

  it("weist auf STOERUNG ohne Spalte ID hin", () => {
    renderReport(diagnosis({ incidentTable: "without-id" }));
    expect(screen.getByText(/Tabelle STOERUNG erkannt, aber ohne Spalte ID/)).toBeInTheDocument();
  });

  it("überlässt den STOERUNG-Hinweis dem Befund der Prüfung und schweigt ohne die Prüfung", () => {
    const { unmount } = renderReport(diagnosis({ findings: [finding({ check: "incident", severity: "info", title: "Index Id fehlt vermutlich" })] }));
    expect(screen.queryByText(/Tabelle STOERUNG erkannt/)).not.toBeInTheDocument();
    expect(screen.getByText("Index Id fehlt vermutlich")).toBeInTheDocument();
    unmount();

    renderReport(diagnosis({ checks: ["header", "tables"] }));
    expect(screen.queryByText(/Tabelle STOERUNG erkannt/)).not.toBeInTheDocument();
  });

  it("zeigt ohne STOERUNG keinen Hinweis und ohne Tabellen keinen nächsten Schritt", () => {
    renderReport(diagnosis({ incidentTable: "absent", tables: [], file: facts() }));
    expect(screen.queryByText(/STOERUNG/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "0 Tabellen" })).toBeInTheDocument();
    expect(screen.queryByText("So reparierst du die Datei")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("zeigt Befunde einer Tabelle direkt bei der Tabelle", () => {
    renderReport(diagnosis({ tables: [table()], findings: [finding({ table: "STOERUNG", column: "MELDUNG" })] }));
    expect(screen.getByRole("list", { name: "Befunde zu STOERUNG" })).toBeInTheDocument();
  });
});
