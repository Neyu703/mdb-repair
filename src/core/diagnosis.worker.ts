import "./browserGlobals";
import { diagnose, openDatabase } from "./diagnosis";
import type { Diagnosis } from "./report";

export type WorkerResult = { report: Diagnosis } | { error: string };

export const UNREADABLE =
  "Die Datenbank lässt sich nicht lesen. Sie kann stark beschädigt, verschlüsselt oder keine Access-Datei sein.";

export async function handleFile(file: Blob): Promise<WorkerResult> {
  try {
    return { report: diagnose(openDatabase(await file.arrayBuffer())) };
  } catch {
    return { error: UNREADABLE };
  }
}

self.onmessage = async ({ data }: MessageEvent<Blob>) => {
  self.postMessage(await handleFile(data));
};
