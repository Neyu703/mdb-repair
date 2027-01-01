import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

  it("stays quiet without a newer version or when the check fails", async () => {
    vi.mocked(check).mockResolvedValueOnce(null);
    await expect(findUpdate()).resolves.toBeNull();
    vi.mocked(check).mockRejectedValueOnce(new Error("offline"));
    await expect(findUpdate()).resolves.toBeNull();
    expect(check).toHaveBeenCalledWith({ timeout: 5000 });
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
