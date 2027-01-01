// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExportResponse, ExportedTable } from "../core/report";
import { i18n } from "../i18n";
import { table } from "./__fixtures__/diagnosis";
import { workerFactory } from "./__fixtures__/fakeWorker";
import * as download from "./download";
import { TablesSection } from "./TablesSection";

const file = new File(["data"], "a.mdb");
const tables = [table(), table({ name: "ARCHIV" })];
const exported = (overrides: Partial<ExportedTable> = {}): ExportedTable => ({
  name: "STOERUNG",
  rows: 3,
  headerRows: 3,
  damaged: [],
  unreadable: false,
  ...overrides,
});

function renderSection(source: () => { file: File } | null = () => ({ file })) {
  const factory = workerFactory();
  const view = render(<TablesSection tables={tables} findings={[]} source={source} createWorker={factory.create} />);
  const reply = (index: number, data: ExportResponse) =>
    act(() => factory.workers[index].reply(data as never));
  return { ...factory, reply, view };
}

const all = () => screen.getByRole("button", { name: "Download all tables (ZIP)" });
const one = () => screen.getAllByRole("button", { name: "Download rows (CSV)", hidden: true })[0];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("row export", () => {
  it("downloads all tables and confirms that nothing is missing", async () => {
    const save = vi.spyOn(download, "download").mockImplementation(() => {});
    const { workers, reply } = renderSection();

    await userEvent.click(all());
    expect(workers[0].postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "export", tables: ["STOERUNG", "ARCHIV"], zip: true, delimiter: "," }),
    );
    expect(all()).toHaveAttribute("aria-busy", "true");
    expect(one()).toBeDisabled();

    reply(0, { exported: { download: { name: "a_tables.zip", data: new Uint8Array([1]), type: "application/zip" }, tables: [exported()] } });
    expect(save).toHaveBeenCalledWith("a_tables.zip", new Uint8Array([1]), "application/zip");
    expect(screen.getByText("All rows were exported.")).toBeInTheDocument();
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("names what is missing and uses the semicolon for German", async () => {
    await act(() => i18n.changeLanguage("en"));
    const { workers, reply } = renderSection();
    await userEvent.click(one());
    expect(workers[0].postMessage).toHaveBeenCalledWith(expect.objectContaining({ tables: ["STOERUNG"], zip: false }));
    reply(0, {
      exported: {
        download: null,
        tables: [exported({ rows: 1, damaged: ["TEXT"] }), exported({ name: "ARCHIV", rows: 2 }), exported({ name: "X", unreadable: true })],
      },
    });
    expect(screen.getByText("STOERUNG: 1 of 3 rows exported. Values that cannot be read are empty in: TEXT.")).toBeInTheDocument();
    expect(screen.getByText("ARCHIV: 2 of 3 rows exported.")).toBeInTheDocument();
    expect(screen.getByText("X: not readable, no file.")).toBeInTheDocument();

    await act(() => i18n.changeLanguage("de"));
    await userEvent.click(screen.getByRole("button", { name: "Alle Tabellen herunterladen (ZIP)" }));
    expect(workers[1].postMessage).toHaveBeenCalledWith(expect.objectContaining({ delimiter: ";" }));
  });

  it("shows when the worker answers with a failure, crashes or cannot start", async () => {
    const { workers, reply, view } = renderSection();
    await userEvent.click(all());
    reply(0, { failed: true });
    expect(screen.getByRole("alert")).toHaveTextContent("The export did not work.");

    await userEvent.click(all());
    act(() => workers[1].fail());
    expect(screen.getByRole("alert")).toBeInTheDocument();

    await userEvent.click(all());
    view.unmount();
    expect(workers[2].terminate).toHaveBeenCalled();
  });

  it("reports a worker that cannot be created", async () => {
    const createWorker = () => {
      throw new Error("no workers");
    };
    render(<TablesSection tables={tables} findings={[]} source={() => ({ file })} createWorker={createWorker} />);
    await userEvent.click(all());
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("does nothing once the file is gone", async () => {
    const { workers } = renderSection(() => null);
    await userEvent.click(all());
    expect(workers).toHaveLength(0);
  });
});
