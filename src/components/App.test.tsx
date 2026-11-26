// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { describe, expect, it } from "vitest";
import { createAppStore } from "../store/diagnosis";
import { workerFactory } from "./__fixtures__/fakeWorker";
import { App } from "./App";

describe("App", () => {
  it("zeigt Prüfung und Reparatur und reicht die Worker-Fabrik durch", async () => {
    const { create } = workerFactory();
    render(
      <Provider store={createAppStore()}>
        <App createWorker={create} />
      </Provider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Access-Datenbank reparieren" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "1. Datei prüfen" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "2. Datenbank reparieren" })).toBeInTheDocument();

    await userEvent.upload(screen.getByLabelText("Access-Datenbank auswählen"), new File(["daten"], "a.mdb"));
    expect(create).toHaveBeenCalledTimes(1);
  });
});
