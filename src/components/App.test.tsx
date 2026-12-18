// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { describe, expect, it } from "vitest";
import { createAppStore } from "../store/diagnosis";
import { workerFactory } from "./__fixtures__/fakeWorker";
import { App, REPOSITORY_URL } from "./App";

describe("App", () => {
  it("zeigt Prüfung und Reparatur und reicht die Worker-Fabrik durch", async () => {
    const { create } = workerFactory();
    render(
      <Provider store={createAppStore()}>
        <App createWorker={create} />
      </Provider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Access-Datenbank reparieren" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Prüfen" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Reparieren" })).toBeInTheDocument();

    expect(screen.getByText("„Id“ ist in dieser Tabelle kein Index.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Quelltext auf GitHub" })).toHaveAttribute("href", REPOSITORY_URL);
    expect(screen.getByText(/SmartScreen/)).toBeInTheDocument();

    await userEvent.upload(screen.getByLabelText("Access-Datenbank auswählen"), new File(["daten"], "a.mdb"));
    expect(create).toHaveBeenCalledTimes(1);
  });
});
