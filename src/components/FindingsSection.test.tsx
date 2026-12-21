// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { message } from "../core/message";
import { CHECK_IDS } from "../core/report";
import { finding } from "./__fixtures__/diagnosis";
import { FindingsSection } from "./FindingsSection";

const findings = [
  finding({ severity: "info", title: message("objects.linked.title"), detail: message("objects.linked.detail", { located: "Table A", names: "B", from: "" }), check: "objects" }),
  finding({ severity: "error", title: message("header.truncated.title"), check: "header", detail: message("header.truncated.detail", { pageSize: 4096, rest: 100 }) }),
  finding({ severity: "warning", title: message("keys.idDuplicate.title"), detail: message("keys.idDuplicate.detail", { repeated: "x" }), check: "keys", table: "KUNDEN", column: "ID" }),
  finding({ severity: "error", title: message("tables.rowsMissing.title"), check: "tables", table: "ARCHIV" }),
];

const titles = (): string[] =>
  within(screen.getByRole("list", { name: "Findings" }))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("strong")?.textContent ?? "");

describe("FindingsSection", () => {
  it("shows all findings, errors first, with check and location", () => {
    render(<FindingsSection findings={findings} checks={[...CHECK_IDS]} />);
    expect(titles()).toEqual(["File is truncated", "Rows missing", "Duplicate ID", "Linked tables"]);
    expect(screen.getByText(/the last page is only 100 bytes long/)).toBeInTheDocument();
    expect(screen.getByText("Keys · Table KUNDEN, Column ID")).toBeInTheDocument();
    expect(screen.getByText("File header")).toBeInTheDocument();
    expect(screen.getAllByText("Error")).toHaveLength(2);
    expect(screen.getByText("Warning")).toBeInTheDocument();
    expect(screen.getByText("Note")).toBeInTheDocument();
    expect(screen.queryByText(/Not checked/)).not.toBeInTheDocument();
  });

  it("filters by severity and counts per severity", async () => {
    render(<FindingsSection findings={findings.slice(1)} checks={[...CHECK_IDS]} />);
    const filter = screen.getByRole("group", { name: "Filter findings" });
    expect(within(filter).getAllByRole("button").map((button) => button.textContent)).toEqual(["All (3)", "Errors (2)", "Warnings (1)", "Notes (0)"]);

    await userEvent.click(within(filter).getByRole("button", { name: "Warnings (1)" }));
    expect(titles()).toEqual(["Duplicate ID"]);

    await userEvent.click(within(filter).getByRole("button", { name: "Notes (0)" }));
    expect(screen.getByText("No findings of this kind.")).toBeInTheDocument();

    await userEvent.click(within(filter).getByRole("button", { name: "All (3)" }));
    expect(titles()).toHaveLength(3);
  });

  it("reports when nothing was found and names skipped checks", () => {
    render(<FindingsSection findings={[]} checks={["header", "tables", "objects", "names", "incident"]} />);
    expect(screen.getByText("The enabled checks found nothing unusual.")).toBeInTheDocument();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(screen.getByText("Not checked: Columns, Keys, Values. Turn them on under \"Check options\".")).toBeInTheDocument();
  });
});
