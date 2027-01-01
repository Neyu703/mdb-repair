import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findUpdate } from "./desktopUpdater";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));

describe("findUpdate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(isTauri).mockReturnValue(true);
  });

  it("does not look in the browser", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    await expect(findUpdate()).resolves.toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  afterEach(() => vi.useRealTimers());

  it("stays quiet without a newer version", async () => {
    vi.mocked(check).mockResolvedValue(null);
    await expect(findUpdate()).resolves.toBeNull();
    expect(check).toHaveBeenCalledExactlyOnceWith({ timeout: 30_000 });
  });

  it("asks again when the request fails", async () => {
    vi.useFakeTimers();
    vi.mocked(check)
      .mockRejectedValueOnce(new Error("error sending request"))
      .mockResolvedValue({ version: "1.0.2" } as unknown as Update);
    const found = findUpdate();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(found).resolves.toMatchObject({ version: "1.0.2" });
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("gives up quietly after three attempts", async () => {
    vi.useFakeTimers();
    vi.mocked(check).mockRejectedValue(new Error("offline"));
    const found = findUpdate();
    await vi.advanceTimersByTimeAsync(35_000);
    await expect(found).resolves.toBeNull();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("installs the found version and restarts", async () => {
    const downloadAndInstall = vi.fn().mockResolvedValue(undefined);
    vi.mocked(check).mockResolvedValue({ version: "1.0.2", downloadAndInstall } as unknown as Update);
    const update = await findUpdate();
    expect(update?.version).toBe("1.0.2");
    await update?.install();
    expect(downloadAndInstall).toHaveBeenCalled();
    expect(relaunch).toHaveBeenCalled();
  });
});
