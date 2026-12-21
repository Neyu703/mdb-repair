// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { facts } from "./__fixtures__/diagnosis";
import { FileFactsList } from "./FileFactsList";

describe("FileFactsList", () => {
  it("zeigt Format, Größe, Seitengröße, Erstellung und Kennwort", () => {
    render(<FileFactsList facts={facts({ creationDate: "2023-11-14T09:05:00", hasPassword: true })} />);
    const list = screen.getByLabelText("Dateikopf");
    expect(list).toHaveTextContent("FormatJet 4 (Access 2000–2003)");
    expect(list).toHaveTextContent("Größe13,5 MB (14.155.776 Byte)");
    expect(list).toHaveTextContent("Seitengröße4.096 Byte");
    expect(list).toHaveTextContent("Erstellt14.11.2023, 09:05");
    expect(list).toHaveTextContent("Kennwortgesetzt");
  });

  it("nennt unbekannte Werte", () => {
    render(<FileFactsList facts={facts({ format: null, pageSize: null, creationDate: null })} />);
    const list = screen.getByLabelText("Dateikopf");
    expect(list).toHaveTextContent("Formatunbekannt");
    expect(list).toHaveTextContent("Seitengrößeunbekannt");
    expect(list).toHaveTextContent("Erstelltunbekannt");
    expect(list).toHaveTextContent("Kennwortkeins");
  });

  it("zeigt ein unlesbares Erstellungsdatum unverändert", () => {
    render(<FileFactsList facts={facts({ creationDate: "irgendwann" })} />);
    expect(screen.getByLabelText("Dateikopf")).toHaveTextContent("Erstelltirgendwann");
  });
});
