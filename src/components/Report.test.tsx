// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { message } from "../core/message";
import type { Diagnosis, LostObjects } from "../core/report";
import { diagnosis, facts, fileInfo, finding, nothingLost, options, table } from "./__fixtures__/diagnosis";
import { Report } from "./Report";

const KEEPS_EVERYTHING = /Everything is kept: tables, indexes, field properties, queries, relationships, forms, reports, macros and VBA\./;

const renderReport = (report: Diagnosis) => render(<Report file={fileInfo()} options={options()} report={report} source={() => null} />);

describe("Report", () => {
  it("shows a readable database without losses", () => {
    renderReport(diagnosis());
    expect(screen.getByText("Rescuable")).toBeInTheDocument();
    expect(screen.getByText(/The check found no errors/)).toBeInTheDocument();
    expect(within(screen.getByLabelText("File header")).getByText("Jet 4 (Access 2000–2003)")).toBeInTheDocument();
    expect(screen.getByText(KEEPS_EVERYTHING)).toBeInTheDocument();
    expect(screen.getByText(/The file contains no queries, forms, reports, macros, VBA modules or relationships/)).toBeInTheDocument();
    expect(screen.queryByText("Fallback route")).not.toBeInTheDocument();
    expect(screen.getByText(/Table STOERUNG detected: if Access reports/)).toBeInTheDocument();
    expect(screen.getByText("How to repair the file")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the \"Repair\" section" })).toHaveAttribute("href", "#repair");
    expect(screen.queryByRole("link", { name: "Download repair script" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Findings" })).toBeInTheDocument();
    expect(screen.getByText(/"2 = check only" additionally checks indexes/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "1 table" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Export report" })).toBeInTheDocument();
  });

  it("gives no verdict on rescuability without the table check", () => {
    renderReport(diagnosis({ verdict: "unchecked", checks: ["names"] }));
    expect(screen.getByText("Not checked")).toBeInTheDocument();
    expect(screen.queryByText("Rescuable")).not.toBeInTheDocument();
    expect(screen.getByText(/Turn on the table check and check again/)).toBeInTheDocument();
  });

  it("shows a damaged file", () => {
    renderReport(diagnosis({ verdict: "damaged", findings: [finding({ severity: "error" })] }));
    expect(screen.getByText("Damaged")).toBeInTheDocument();
    expect(screen.getByText(/Look for a backup copy first/)).toBeInTheDocument();
  });

  it("lists the contents and names what only the fallback route loses", () => {
    const lost: LostObjects = { queries: 2, forms: 1, reports: 3, macros: 1, modules: 2, relationships: 1 };
    renderReport(diagnosis({ lost }));
    expect(screen.getByText("In the file: 2 queries, 1 form, 3 reports, 1 macro, 2 VBA modules, 1 relationship.")).toBeInTheDocument();
    expect(screen.getByText("Fallback route")).toBeInTheDocument();
    expect(screen.getByText(/These would then be missing: 1 form, 3 reports, 1 macro, 2 VBA modules\./)).toBeInTheDocument();
  });

  it("shows no fallback route when only queries and relationships exist", () => {
    renderReport(diagnosis({ lost: { ...nothingLost, queries: 1, relationships: 2 } }));
    expect(screen.getByText("In the file: 1 query, 2 relationships.")).toBeInTheDocument();
    expect(screen.queryByText("Fallback route")).not.toBeInTheDocument();
  });

  it("reports an unreadable object catalog", () => {
    renderReport(diagnosis({ lost: null }));
    expect(screen.getByText(/The object catalog is not readable/)).toBeInTheDocument();
    expect(screen.queryByText("Fallback route")).not.toBeInTheDocument();
  });

  it("says nothing about the object catalog without the object check", () => {
    renderReport(diagnosis({ lost: null, checks: ["header", "tables"] }));
    expect(screen.getByText(KEEPS_EVERYTHING)).toBeInTheDocument();
    expect(screen.queryByText(/object catalog/)).not.toBeInTheDocument();
    expect(screen.getByText(/Not checked: Columns, Keys, Values, Objects, Names, Incident program\./)).toBeInTheDocument();
  });

  it("points out STOERUNG without a column ID", () => {
    renderReport(diagnosis({ incidentTable: "without-id" }));
    expect(screen.getByText(/Table STOERUNG detected, but without a column ID/)).toBeInTheDocument();
  });

  it("leaves the STOERUNG note to the finding of the check and is silent without the check", () => {
    const { unmount } = renderReport(diagnosis({ findings: [finding({ check: "incident", severity: "info", title: message("incident.noId.title"), detail: message("incident.noId.detail") })] }));
    expect(screen.queryByText(/Table STOERUNG detected/)).not.toBeInTheDocument();
    expect(screen.getByText("STOERUNG without column ID")).toBeInTheDocument();
    unmount();

    renderReport(diagnosis({ checks: ["header", "tables"] }));
    expect(screen.queryByText(/Table STOERUNG detected/)).not.toBeInTheDocument();
  });

  it("shows no note without STOERUNG and no next step without tables", () => {
    renderReport(diagnosis({ incidentTable: "absent", tables: [], file: facts() }));
    expect(screen.queryByText(/STOERUNG/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "0 tables" })).toBeInTheDocument();
    expect(screen.queryByText("How to repair the file")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows findings of a table right at the table", () => {
    renderReport(diagnosis({ tables: [table()], findings: [finding({ table: "STOERUNG", column: "MELDUNG" })] }));
    expect(screen.getByRole("list", { name: "Findings for STOERUNG" })).toBeInTheDocument();
  });
});
