import "./browserGlobals";
import { diagnose, unreadableFindings } from "./diagnosis";
import { DEFAULT_OPTIONS } from "./report";
import type { CheckOptions, WorkerRequest, WorkerResult } from "./report";

export type { WorkerResult } from "./report";

export const UNREADABLE =
  "Die Datenbank lässt sich nicht lesen. Sie kann stark beschädigt, verschlüsselt oder keine Access-Datei sein.";

export async function handleFile(file: Blob, options: CheckOptions = DEFAULT_OPTIONS): Promise<WorkerResult> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { error: UNREADABLE, findings: [] };
  }
  try {
    return { report: diagnose(bytes, options) };
  } catch (error) {
    return { error: UNREADABLE, findings: unreadableFindings(bytes, error) };
  }
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  self.postMessage(await handleFile(data.file, data.options));
};
