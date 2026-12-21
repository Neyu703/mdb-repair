// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { facts } from "./__fixtures__/diagnosis";
import { FileFactsList } from "./FileFactsList";

describe("FileFactsList", () => {
  it("shows format, size, page size, creation and password", () => {
    render(<FileFactsList facts={facts({ creationDate: "2023-11-14T09:05:00", hasPassword: true })} />);
    const list = screen.getByLabelText("File header");
    expect(list).toHaveTextContent("FormatJet 4 (Access 2000–2003)");
    expect(list).toHaveTextContent("Size13.5 MB (14,155,776 bytes)");
    expect(list).toHaveTextContent("Page size4,096 bytes");
    expect(list).toHaveTextContent("CreatedNov 14, 2023, 9:05 AM");
    expect(list).toHaveTextContent("Passwordset");
  });

  it("names unknown values", () => {
    render(<FileFactsList facts={facts({ format: null, pageSize: null, creationDate: null })} />);
    const list = screen.getByLabelText("File header");
    expect(list).toHaveTextContent("Formatunknown");
    expect(list).toHaveTextContent("Page sizeunknown");
    expect(list).toHaveTextContent("Createdunknown");
    expect(list).toHaveTextContent("Passwordnone");
  });

  it("shows an unreadable creation date unchanged", () => {
    render(<FileFactsList facts={facts({ creationDate: "sometime" })} />);
    expect(screen.getByLabelText("File header")).toHaveTextContent("Createdsometime");
  });
});
