// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18nController } from "../index";
import { LanguageSwitcher } from "./LanguageSwitcher";

describe("LanguageSwitcher", () => {
  afterEach(async () => {
    await act(async () => {
      await i18nController.setLanguage("en");
    });
  });

  it("marks the current language and switches the whole app language", async () => {
    render(<LanguageSwitcher controller={i18nController} label="Language" names={{ en: "English", de: "Deutsch" }} />);
    expect(screen.getByRole("button", { name: /EN/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /DE/ })).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(screen.getByRole("button", { name: /DE/ }));

    expect(i18nController.i18n.language).toBe("de");
    expect(document.documentElement.lang).toBe("de");
    expect(window.localStorage.getItem("mdb-repair.language")).toBe("de");
    expect(document.title).toBe(i18nController.i18n.t("meta.title"));
    expect(screen.getByRole("button", { name: /DE/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("ignores a pick the controller does not accept", async () => {
    const setLanguage = vi.fn();
    const controller = { ...i18nController, isLanguage: (value: unknown): value is "en" | "de" => value === "never", setLanguage };
    render(<LanguageSwitcher controller={controller} label="Language" names={{ en: "English", de: "Deutsch" }} />);
    await userEvent.click(screen.getByRole("button", { name: /DE/ }));
    expect(setLanguage).not.toHaveBeenCalled();
  });
});
