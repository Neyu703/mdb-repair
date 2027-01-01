// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { message } from "../core/message";
import { diagnosis, fileInfo, finding, nothingLost, options, table } from "./__fixtures__/diagnosis";
import { exportName, reportJson, reportText } from "./exportReport";

const MODIFIED = new Date(2023, 10, 14, 9, 5).getTime();

describe("reportText", () => {
  it("writes file, result, findings and tables as English text", () => {
    const report = diagnosis({
      verdict: "damaged",
      lost: { ...nothingLost, queries: 2, forms: 1 },
      checks: ["header", "tables", "objects"],
      tables: [table(), table({ name: "ARCHIV", columns: ["TEXT"], headerRows: 10, readRows: 4, error: message("tables.missingWhileReading", { count: 6 }) })],
      findings: [
        finding({ severity: "warning", title: message("keys.idDuplicate.title"), table: "STOERUNG", column: "ID", detail: message("keys.idDuplicate.detail", { repeated: "ID 7 appears twice." }) }),
        finding({ check: "header", severity: "error", title: message("header.truncated.title"), detail: message("header.truncated.detail", { pageSize: 4096, rest: 100 }) }),
      ],
    });
    expect(reportText({ file: fileInfo({ modified: MODIFIED }), options: options({ rowLimit: 10_000 }), report }).replace(/[\u202f\u00a0]/g, " ")).toBe(
      [
        "Check report for Customers.mdb",
        "File: 13.5 MB · modified Nov 14, 2023, 9:05 AM",
        "Format: Jet 4 (Access 2000–2003)",
        "Size: 13.5 MB (14,155,776 bytes)",
        "Page size: 4,096 bytes",
        "Created: unknown",
        "Password: none",
        "Rows per table: at most 10,000",
        "",
        "Result: Damaged",
        "The check found errors. The repair program tries anyway, but may abort on the affected tables. Look for a backup copy first.",
        "Objects: 2 queries, 1 form",
        "Not checked: Columns, Keys, Values, Names, Incident program",
        "",
        "Findings (2):",
        "- [Error] File is truncated",
        "  The file size is not a multiple of the page size (4,096 bytes), the last page is only 100 bytes long. Typical for an aborted copy or a full disk. If possible copy the original again.",
        "- [Warning] Duplicate ID (Table STOERUNG, Column ID)",
        "  ID 7 appears twice. If the column is the primary key, its index fails because of this. Check the duplicate rows in Access.",
        "",
        "Tables (2):",
        "- STOERUNG: 3 rows, Warning",
        "  2 columns: ID, MELDUNG",
        "- ARCHIV: 4 of 10 rows, Error",
        "  1 column: TEXT",
        "  Read error: 6 rows are missing while reading",
        "",
      ].join("\n"),
    );
  });

  it("writes an empty, fully checked file briefly", () => {
    const text = reportText({ file: fileInfo(), options: options(), report: diagnosis({ tables: [] }) });
    expect(text).toContain("Rows per table: all\n");
    expect(text).toContain("Result: Rescuable\n");
    expect(text).toContain("Objects: no queries, forms, reports, macros, VBA modules or relationships\n");
    expect(text).not.toContain("Not checked");
    expect(text).toContain("Findings (0):\n- none\n");
    expect(text).toContain("Tables (0):\n- none\n");
  });

  it("names an unreadable object catalog and omits unchecked objects", () => {
    expect(reportText({ file: fileInfo(), options: options(), report: diagnosis({ lost: null }) })).toContain("Objects: object catalog not readable\n");
    expect(reportText({ file: fileInfo(), options: options(), report: diagnosis({ checks: ["tables"] }) })).not.toContain("Objects:");
  });
});

describe("reportJson", () => {
  it("contains file, options and diagnosis", () => {
    const input = {
      file: fileInfo(),
      options: options(),
      report: diagnosis({ findings: [finding({ severity: "error" })], tables: [table(), table({ name: "ARCHIV", error: message("tables.missingWhileReading", { count: 6 }) })] }),
    };
    const exported = JSON.parse(reportJson(input));
    expect(exported.language).toBe("en");
    expect(exported.file).toEqual(input.file);
    expect(exported.options).toEqual(input.options);
    expect(exported.report.findings[0]).toMatchObject({ ...input.report.findings[0], titleText: "Impossible date", detailText: expect.stringContaining("1 value is affected") });
    expect(exported.report.tables.map((entry: { errorText: string | null }) => entry.errorText)).toEqual([null, "6 rows are missing while reading"]);
    expect(reportJson(input).endsWith("}\n")).toBe(true);
  });
});

describe("exportName", () => {
  it("replaces the extension", () => {
    expect(exportName("Customers.mdb", "txt")).toBe("Customers_check-report.txt");
    expect(exportName("old.v2.accdb", "json")).toBe("old.v2_check-report.json");
    expect(exportName("without", "txt")).toBe("without_check-report.txt");
  });
});
