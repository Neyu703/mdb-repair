// @vitest-environment jsdom
import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import { message } from "../core/message";
import { DEFAULT_OPTIONS } from "../core/report";
import { createAppStore } from "../store/diagnosis";
import { diagnosis, finding } from "./__fixtures__/diagnosis";
import { workerFactory } from "./__fixtures__/fakeWorker";
import { DiagnosisPanel } from "./DiagnosisPanel";
import styles from "./DiagnosisPanel.module.scss";

const report = diagnosis();
const options = DEFAULT_OPTIONS;
const MODIFIED = new Date(2023, 10, 14, 9, 5).getTime();
const MULTIPLE_FILES = "Please drop only one database at a time.";
const database = (name = "a.mdb"): File => new File(["data"], name, { lastModified: MODIFIED });

function renderPanel() {
  const factory = workerFactory();
  render(
    <Provider store={createAppStore()}>
      <DiagnosisPanel createWorker={factory.create} />
    </Provider>,
  );
  return {
    ...factory,
    input: screen.getByLabelText<HTMLInputElement>("Choose an Access database"),
    dropZone: screen.getByTestId("drop-zone"),
  };
}

// jsdom has no DragEvent, so its init dictionary drops relatedTarget; set it on the event itself
function dragLeave(target: Element, relatedTarget: Element): void {
  const event = createEvent.dragLeave(target);
  Object.defineProperty(event, "relatedTarget", { value: relatedTarget });
  fireEvent(target, event);
}

describe("DiagnosisPanel", () => {
  it("shows the table being checked", async () => {
    const { input, workers } = renderPanel();
    await userEvent.upload(input, database());
    act(() => workers[0].reply({ progress: { done: 1, total: 4, table: "ARCHIV" } } as never));
    expect(screen.getByRole("progressbar", { name: "Table 2 of 4: ARCHIV" })).toHaveAttribute("aria-valuenow", "25");
    act(() => workers[0].reply({ report }));
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("checks an encrypted file again with the password and keeps it for a rescan", async () => {
    const { input, workers } = renderPanel();
    const file = database();
    await userEvent.upload(input, file);
    act(() => workers[0].reply({ error: message("worker.passwordNeeded"), findings: [], password: "needed" }));

    await userEvent.type(screen.getByLabelText("Database password"), "geheim");
    await userEvent.click(screen.getByRole("button", { name: "Check with password" }));
    expect(workers[1].postMessage).toHaveBeenCalledWith({ file, options, password: "geheim" });

    act(() => workers[1].reply({ error: message("worker.passwordWrong"), findings: [], password: "wrong" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This password does not open the database.");
    expect(screen.getByLabelText("Database password")).toHaveAttribute("aria-invalid", "true");
  });

  it("checks a chosen file and shows the diagnosis", async () => {
    const { input, workers } = renderPanel();
    const file = database();

    await userEvent.upload(input, file);
    expect(workers[0].postMessage).toHaveBeenCalledWith({ file, options });
    expect(input.value).toBe("");
    expect(screen.getByText("Selected file")).toBeInTheDocument();
    expect(screen.getByText("a.mdb")).toBeInTheDocument();
    expect(screen.getByText("0.0 MB · modified Nov 14, 2023, 9:05 AM")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Reading database …" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    act(() => workers[0].reply({ report }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("Rescuable")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.queryByText("a.mdb")).not.toBeInTheDocument();
    expect(screen.queryByText("Rescuable")).not.toBeInTheDocument();
  });

  it("shows the error of an unreadable file with its findings about the file header", async () => {
    const { input, workers } = renderPanel();

    await userEvent.upload(input, database());
    act(() => workers[0].reply({ error: message("worker.unreadable"), findings: [finding({ check: "header", severity: "error", title: message("header.foreign.title"), detail: message("header.foreign.detail") })] }));
    expect(screen.getByRole("alert")).toHaveTextContent("The database cannot be read");
    expect(within(screen.getByRole("list", { name: "Findings about the file header" })).getByText("Not an Access file")).toBeInTheDocument();
  });

  it("shows an error without findings and without an empty list", async () => {
    const { input, workers } = renderPanel();

    await userEvent.upload(input, database());
    act(() => workers[0].reply({ error: message("worker.unreadable"), findings: [] }));
    expect(screen.getByRole("alert")).toHaveTextContent("The database cannot be read");
    expect(screen.queryByRole("list", { name: "Findings about the file header" })).not.toBeInTheDocument();
  });

  it("offers a re-check of the same file after changed options", async () => {
    const { input, workers } = renderPanel();
    const file = database();

    await userEvent.upload(input, file);
    await userEvent.click(screen.getByRole("switch", { name: "Values" }));
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();

    act(() => workers[0].reply({ report }));
    expect(screen.getByText("The check options have changed since this check.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Check again" }));
    const changed = { ...options, enabled: { ...options.enabled, values: false } };
    expect(workers[1].postMessage).toHaveBeenCalledWith({ file, options: changed });
    act(() => workers[1].reply({ report }));
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("switch", { name: "Values" }));
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Values" }));
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
  });

  it("cancels a running check", async () => {
    const { input, workers } = renderPanel();

    await userEvent.upload(input, database());
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(screen.queryByText("a.mdb")).not.toBeInTheDocument();
  });

  it("ignores a selection without a file", () => {
    const { input, create } = renderPanel();

    fireEvent.change(input, { target: { files: [] } });
    expect(create).not.toHaveBeenCalled();
  });

  it("opens the file chooser via the button", async () => {
    const { input } = renderPanel();
    const click = vi.spyOn(input, "click");

    await userEvent.click(screen.getByRole("button", { name: "Choose file" }));
    expect(click).toHaveBeenCalled();
  });

  it("highlights the drop zone while dragging and clears it only when leaving outwards", () => {
    const { dropZone } = renderPanel();
    const child = screen.getByText("Drop a database (.mdb, .accdb) here");

    fireEvent.dragOver(dropZone);
    expect(dropZone).toHaveClass(styles.drop, styles.dropActive);

    dragLeave(dropZone, child);
    expect(dropZone).toHaveClass(styles.dropActive);

    dragLeave(dropZone, document.body);
    expect(dropZone).not.toHaveClass(styles.dropActive);

    fireEvent.dragOver(dropZone);
    fireEvent.dragLeave(dropZone);
    expect(dropZone).not.toHaveClass(styles.dropActive);
  });

  it("checks a dropped file", () => {
    const { dropZone, workers } = renderPanel();
    const file = database();

    fireEvent.dragOver(dropZone);
    fireEvent.drop(dropZone, { dataTransfer: { files: [file] } });
    expect(dropZone).not.toHaveClass(styles.dropActive);
    expect(workers[0].postMessage).toHaveBeenCalledWith({ file, options });
  });

  it("rejects several dropped files and clears the message on the next attempt", async () => {
    const { dropZone, input, create } = renderPanel();

    fireEvent.drop(dropZone, { dataTransfer: { files: [database("a.mdb"), database("b.mdb")] } });
    expect(screen.getByRole("alert")).toHaveTextContent(MULTIPLE_FILES);
    expect(dropZone).toHaveClass(styles.dropInvalid);
    expect(create).not.toHaveBeenCalled();

    fireEvent.drop(dropZone, { dataTransfer: { files: [] } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(dropZone).not.toHaveClass(styles.dropInvalid);
    expect(create).not.toHaveBeenCalled();

    fireEvent.drop(dropZone, { dataTransfer: { files: [database("a.mdb"), database("b.mdb")] } });
    fireEvent.drop(dropZone, { dataTransfer: { files: [database("c.mdb")] } });
    expect(screen.queryByText(MULTIPLE_FILES)).not.toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);

    fireEvent.drop(dropZone, { dataTransfer: { files: [database("a.mdb"), database("b.mdb")] } });
    await userEvent.upload(input, database("d.mdb"));
    expect(screen.queryByText(MULTIPLE_FILES)).not.toBeInTheDocument();
  });
});
