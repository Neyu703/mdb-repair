// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { diagnosis, fileInfo, options } from "./__fixtures__/diagnosis";
import * as download from "./download";
import { ExportBar } from "./ExportBar";
import { reportJson, reportText } from "./exportReport";

const input = { file: fileInfo(), options: options(), report: diagnosis() };

function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ExportBar", () => {
  it("lädt den Bericht als Text und als JSON herunter", () => {
    const downloadText = vi.spyOn(download, "downloadText").mockImplementation(() => {});
    render(<ExportBar {...input} />);

    fireEvent.click(screen.getByRole("button", { name: "Bericht als Text" }));
    expect(downloadText).toHaveBeenCalledWith("Kunden_pruefbericht.txt", reportText(input), "text/plain");

    fireEvent.click(screen.getByRole("button", { name: "Bericht als JSON" }));
    expect(downloadText).toHaveBeenCalledWith("Kunden_pruefbericht.json", reportJson(input), "application/json");
  });

  it("kopiert den Text und meldet das Ergebnis", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<ExportBar {...input} />);

    fireEvent.click(screen.getByRole("button", { name: "Kopieren" }));
    expect(await screen.findByRole("status")).toHaveTextContent("In die Zwischenablage kopiert");
    expect(writeText).toHaveBeenCalledWith(reportText(input));
  });

  it("meldet, wenn die Zwischenablage gesperrt ist", async () => {
    stubClipboard(() => Promise.reject(new Error("verboten")));
    render(<ExportBar {...input} />);

    fireEvent.click(screen.getByRole("button", { name: "Kopieren" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Kopieren nicht möglich");
  });
});
