// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { download, downloadText } from "./download";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("downloadText", () => {
  it("downloads the text through a temporary link and releases the URL afterwards", async () => {
    vi.useFakeTimers();
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:report";
    });
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("a_check-report.txt");
      expect(this.href).toBe("blob:report");
      expect(this.isConnected).toBe(true);
    });

    downloadText("a_check-report.txt", "Hello Ä", "text/plain");
    expect(click).toHaveBeenCalledTimes(1);
    expect(document.querySelector("a")).toBeNull();
    expect(blobs[0].type).toBe("text/plain;charset=utf-8");
    expect(await blobs[0].text()).toBe("Hello Ä");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:report");
  });
});

describe("download", () => {
  it("keeps the type of binary content", () => {
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:zip";
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    download("a.zip", new Uint8Array([1, 2]), "application/zip");
    expect(blobs[0].type).toBe("application/zip");
    expect(blobs[0].size).toBe(2);
  });
});
