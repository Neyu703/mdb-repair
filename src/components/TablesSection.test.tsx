// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { message } from "../core/message";
import { finding, table } from "./__fixtures__/diagnosis";
import { TablesSection } from "./TablesSection";

const tables = [
  table(),
  table({ name: "ARCHIV", columns: ["TEXT"], headerRows: 1234, readRows: 1, error: message("tables.missingWhileReading", { count: 1233 }) }),
  table({ name: "KUNDEN", columns: [], headerRows: 0, readRows: 0 }),
];
const findings = [finding({ table: "KUNDEN", column: "ID", title: message("keys.idDuplicate.title") }), finding({ title: message("worker.unreadable") })];

const names = (): string[] =>
  within(screen.getByRole("list", { name: "Tables" }))
    .getAllByRole("listitem")
    .filter((item) => item.parentElement?.getAttribute("aria-label") === "Tables")
    .map((item) => item.querySelector("summary code")?.textContent ?? "");

describe("TablesSection", () => {
  it("shows every table with rows, status, columns and its own findings", () => {
    render(<TablesSection tables={tables} findings={findings} source={() => null} />);
    expect(screen.getByRole("heading", { name: "3 tables" })).toBeInTheDocument();
    expect(names()).toEqual(["STOERUNG", "ARCHIV", "KUNDEN"]);
    expect(screen.getByText("3 rows")).toBeInTheDocument();
    expect(screen.getByText("OK")).toBeInTheDocument();
    expect(screen.getByText("2 columns: ID, MELDUNG")).toBeInTheDocument();
    expect(screen.getByText("1 of 1,234 rows")).toBeInTheDocument();
    expect(screen.getByText("Error")).toBeInTheDocument();
    expect(screen.getByText("1,233 rows are missing while reading")).toBeInTheDocument();
    expect(screen.getByText("Columns not readable")).toBeInTheDocument();

    const kunden = screen.getByRole("list", { name: "Findings for KUNDEN" });
    expect(within(kunden).getByText("Duplicate ID")).toBeInTheDocument();
    expect(within(kunden).getByText("Values · Column ID")).toBeInTheDocument();
    expect(screen.getAllByText("Warning")).toHaveLength(2);
    expect(screen.queryByText(/cannot be read/)).not.toBeInTheDocument();
  });

  it("searches by name and optionally shows only tables with problems", async () => {
    render(<TablesSection tables={tables} findings={findings} source={() => null} />);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search tables" }), " ar ");
    expect(names()).toEqual(["ARCHIV"]);

    await userEvent.clear(screen.getByRole("searchbox", { name: "Search tables" }));
    await userEvent.click(screen.getByRole("switch", { name: "Only tables with problems" }));
    expect(names()).toEqual(["ARCHIV", "KUNDEN"]);

    await userEvent.type(screen.getByRole("searchbox", { name: "Search tables" }), "STOER");
    expect(screen.getByText("No table matches the search and filter.")).toBeInTheDocument();
  });

  it("reports a file without tables", () => {
    render(<TablesSection tables={[]} findings={[]} source={() => null} />);
    expect(screen.getByRole("heading", { name: "0 tables" })).toBeInTheDocument();
    expect(screen.getByText(/The file contains no tables of its own/)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });
});
