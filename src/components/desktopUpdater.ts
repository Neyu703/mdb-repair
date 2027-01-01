import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

export type PendingUpdate = { version: string; install: () => Promise<void> };

/** Asks the release feed for a newer desktop app; null in the browser, offline or without a feed. */
export async function findUpdate(): Promise<PendingUpdate | null> {
  if (!isTauri()) return null;
  try {
    const update = await check({ timeout: 5000 });
    if (!update) return null;
    return {
      version: update.version,
      install: async () => {
        await update.downloadAndInstall();
        await relaunch();
      },
    };
  } catch {
    // Starting the app must not depend on the network or on a published feed
    return null;
  }
}
