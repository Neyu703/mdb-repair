// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DownloadButton, PROGRAM_URLS } from "./DownloadButton";

describe("DownloadButton", () => {
  it("links both builds of the latest release", () => {
    render(<DownloadButton />);
    const latest = "https://github.com/Neyu703/mdb-repair/releases/latest/download";
    expect(PROGRAM_URLS).toEqual({ x64: `${latest}/mdb-rebuild-64.exe`, x86: `${latest}/mdb-rebuild-32.exe` });
    expect(screen.getByRole("link", { name: "Download repair program (64-bit)" })).toHaveAttribute("href", PROGRAM_URLS.x64);
    expect(screen.getByRole("link", { name: "32-bit version for 32-bit Office" })).toHaveAttribute("href", PROGRAM_URLS.x86);
  });
});
