// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { isTauri } from "@tauri-apps/api/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18nController } from "../i18n";
import { createAppStore } from "../store/diagnosis";
import { workerFactory } from "./__fixtures__/fakeWorker";
import { APP_URL, App, REPOSITORY_URL } from "./App";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn(() => false) }));

describe("App", () => {
  it("offers the desktop app in the browser, not inside it", () => {
    const page = () => <Provider store={createAppStore()}><App /></Provider>;
    const { unmount } = render(page());
    expect(screen.getByRole("link", { name: /Windows app/ })).toHaveAttribute("href", APP_URL);
    unmount();
    vi.mocked(isTauri).mockReturnValue(true);
    render(page());
    expect(screen.queryByRole("link", { name: /Windows app/ })).not.toBeInTheDocument();
    vi.mocked(isTauri).mockReturnValue(false);
  });

  it("shows check and repair and passes the worker factory on", async () => {
    const { create } = workerFactory();
    render(
      <Provider store={createAppStore()}>
        <App createWorker={create} />
      </Provider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Repair Access database" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Check" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Repair" })).toBeInTheDocument();

    expect(screen.getByText("'Id' is not an index in this table.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Source code on GitHub" })).toHaveAttribute("href", REPOSITORY_URL);
    expect(screen.getByText(/SmartScreen/)).toBeInTheDocument();

    await userEvent.upload(screen.getByLabelText("Choose an Access database"), new File(["data"], "a.mdb"));
    expect(create).toHaveBeenCalledTimes(1);
  });

  describe("language switch", () => {
    afterEach(async () => {
      await act(async () => {
        await i18nController.setLanguage("en");
      });
    });

    it("switches the page to German and back", async () => {
      const { create } = workerFactory();
      render(
        <Provider store={createAppStore()}>
          <App createWorker={create} />
        </Provider>,
      );
      await userEvent.click(screen.getByRole("button", { name: /DE/ }));
      expect(screen.getByRole("heading", { level: 1, name: i18nController.i18n.t("app.title") })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { level: 1, name: "Repair Access database" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: /EN/ }));
      expect(screen.getByRole("heading", { level: 1, name: "Repair Access database" })).toBeInTheDocument();
    });
  });
});
