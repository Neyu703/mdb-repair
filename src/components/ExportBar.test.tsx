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
  it("downloads the report as text and as JSON", () => {
    const downloadText = vi.spyOn(download, "downloadText").mockImplementation(() => {});
    render(<ExportBar {...input} />);

    fireEvent.click(screen.getByRole("button", { name: "Report as text" }));
    expect(downloadText).toHaveBeenCalledWith("Customers_check-report.txt", reportText(input), "text/plain");

    fireEvent.click(screen.getByRole("button", { name: "Report as JSON" }));
    expect(downloadText).toHaveBeenCalledWith("Customers_check-report.json", reportJson(input), "application/json");
  });

  it("copies the text and reports the result", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    render(<ExportBar {...input} />);

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Copied to the clipboard");
    expect(writeText).toHaveBeenCalledWith(reportText(input));
  });

  it("reports when the clipboard is blocked", async () => {
    stubClipboard(() => Promise.reject(new Error("forbidden")));
    render(<ExportBar {...input} />);

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Copying not possible");
  });
});
