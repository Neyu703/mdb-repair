// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DownloadButton, SCRIPT_NAME } from "./DownloadButton";

describe("DownloadButton", () => {
  it("links the repair script as a download", () => {
    render(<DownloadButton />);
    const link = screen.getByRole("link", { name: "Download repair script" });
    expect(SCRIPT_NAME).toBe("MDB_repair.cmd");
    expect(link).toHaveAttribute("href", `${import.meta.env.BASE_URL}MDB_repair.cmd`);
    expect(link).toHaveAttribute("download");
  });
});
