// @vitest-environment jsdom
import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import type { Diagnosis } from "../core/report";
import { createAppStore } from "../store/diagnosis";
import { workerFactory } from "./__fixtures__/fakeWorker";
import { DiagnosisPanel, MULTIPLE_FILES, describeFile } from "./DiagnosisPanel";
import styles from "./DiagnosisPanel.module.scss";

const report: Diagnosis = { verdict: "rescuable", tables: [], lost: null, incidentTable: "absent" };
const MODIFIED = new Date(2023, 10, 14, 9, 5).getTime();
const database = (name = "a.mdb"): File => new File(["daten"], name, { lastModified: MODIFIED });

function renderPanel() {
  const factory = workerFactory();
  render(
    <Provider store={createAppStore()}>
      <DiagnosisPanel createWorker={factory.create} />
    </Provider>,
  );
  return {
    ...factory,
    input: screen.getByLabelText<HTMLInputElement>("Access-Datenbank auswählen"),
    dropZone: screen.getByTestId("drop-zone"),
  };
}

// jsdom has no DragEvent, so its init dictionary drops relatedTarget; set it on the event itself
function dragLeave(target: Element, relatedTarget: Element): void {
  const event = createEvent.dragLeave(target);
  Object.defineProperty(event, "relatedTarget", { value: relatedTarget });
  fireEvent(target, event);
}

describe("describeFile", () => {
  it("zeigt Größe in MB mit einer Nachkommastelle und das Änderungsdatum", () => {
    expect(describeFile({ name: "a.mdb", size: 14_155_776, modified: MODIFIED })).toBe("13,5 MB · geändert 14.11.2023, 09:05");
  });
});

describe("DiagnosisPanel", () => {
  it("prüft eine ausgewählte Datei und zeigt die Diagnose", async () => {
    const { input, workers } = renderPanel();
    const file = database();

    await userEvent.upload(input, file);
    expect(workers[0].postMessage).toHaveBeenCalledWith(file);
    expect(input.value).toBe("");
    expect(screen.getByText("Ausgewählte Datei")).toBeInTheDocument();
    expect(screen.getByText("a.mdb")).toBeInTheDocument();
    expect(screen.getByText("0,0 MB · geändert 14.11.2023, 09:05")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Datenbank wird gelesen …" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abbrechen" })).toBeInTheDocument();

    act(() => workers[0].reply({ report }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("Rettbar")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    expect(screen.queryByText("a.mdb")).not.toBeInTheDocument();
    expect(screen.queryByText("Rettbar")).not.toBeInTheDocument();
  });

  it("zeigt den Fehler einer nicht lesbaren Datei", async () => {
    const { input, workers } = renderPanel();

    await userEvent.upload(input, database());
    act(() => workers[0].reply({ error: "nicht lesbar" }));
    expect(screen.getByRole("alert")).toHaveTextContent("nicht lesbar");
  });

  it("bricht eine laufende Prüfung ab", async () => {
    const { input, workers } = renderPanel();

    await userEvent.upload(input, database());
    await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(screen.queryByText("a.mdb")).not.toBeInTheDocument();
  });

  it("ignoriert eine Auswahl ohne Datei", () => {
    const { input, create } = renderPanel();

    fireEvent.change(input, { target: { files: [] } });
    expect(create).not.toHaveBeenCalled();
  });

  it("öffnet die Dateiauswahl über den Button", async () => {
    const { input } = renderPanel();
    const click = vi.spyOn(input, "click");

    await userEvent.click(screen.getByRole("button", { name: "Datei auswählen" }));
    expect(click).toHaveBeenCalled();
  });

  it("hebt die Ablagefläche beim Ziehen hervor und nur beim Verlassen nach außen wieder auf", () => {
    const { dropZone } = renderPanel();
    const child = screen.getByText("Datenbank (.mdb, .accdb) hier ablegen");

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

  it("prüft eine abgelegte Datei", () => {
    const { dropZone, workers } = renderPanel();
    const file = database();

    fireEvent.dragOver(dropZone);
    fireEvent.drop(dropZone, { dataTransfer: { files: [file] } });
    expect(dropZone).not.toHaveClass(styles.dropActive);
    expect(workers[0].postMessage).toHaveBeenCalledWith(file);
  });

  it("weist mehrere abgelegte Dateien ab und löscht die Meldung beim nächsten Versuch", async () => {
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
