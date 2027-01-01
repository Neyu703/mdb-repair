import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

export type PendingUpdate = { version: string; install: () => Promise<void> };

// GitHub sometimes needs more than 20 s or drops the request; asking runs beside the page, so waiting costs nothing
const TIMEOUT = 30_000;
const PAUSES = [5_000, 30_000];

async function ask(): ReturnType<typeof check> {
  for (const pause of PAUSES) {
    try {
      return await check({ timeout: TIMEOUT });
    } catch {
      await new Promise((done) => setTimeout(done, pause));
    }
  }
  return check({ timeout: TIMEOUT });
}

/** Asks the release feed for a newer desktop app; null in the browser, offline or without a feed. */
export async function findUpdate(): Promise<PendingUpdate | null> {
  if (!isTauri()) return null;
  try {
    const update = await ask();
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
