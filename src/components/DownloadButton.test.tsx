// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DownloadButton, SCRIPT_NAME } from "./DownloadButton";

describe("DownloadButton", () => {
  it("verlinkt das Reparaturskript als Download", () => {
    render(<DownloadButton />);
    const link = screen.getByRole("link", { name: "Reparaturskript herunterladen" });
    expect(SCRIPT_NAME).toBe("MDB_reparieren.cmd");
    expect(link).toHaveAttribute("href", `${import.meta.env.BASE_URL}MDB_reparieren.cmd`);
    expect(link).toHaveAttribute("download");
  });
});
