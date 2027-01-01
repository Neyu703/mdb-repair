// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../store/diagnosis";
import { findUpdate } from "./desktopUpdater";
import { UpdateBanner } from "./UpdateBanner";

vi.mock("./desktopUpdater", () => ({ findUpdate: vi.fn() }));

const show = () => render(<Provider store={createAppStore()}><UpdateBanner /></Provider>);

describe("UpdateBanner", () => {
  beforeEach(() => vi.resetAllMocks());

  it("shows nothing without an update", async () => {
    vi.mocked(findUpdate).mockResolvedValue(null);
    const { container } = show();
    await waitFor(() => expect(findUpdate).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("can be put off", async () => {
    const install = vi.fn();
    vi.mocked(findUpdate).mockResolvedValue({ version: "1.0.2", install });
    show();
    expect(await screen.findByText("Version 1.0.2 is available.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(install).not.toHaveBeenCalled();
  });

  it("reports a failed installation and offers another try", async () => {
    const install = vi.fn().mockRejectedValueOnce(new Error("no signature")).mockReturnValue(new Promise(() => {}));
    vi.mocked(findUpdate).mockResolvedValue({ version: "1.0.2", install });
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Install and restart" }));
    expect(await screen.findByText("Version 1.0.2 could not be installed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Installing version 1.0.2 …")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
