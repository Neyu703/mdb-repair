import "./browserGlobals";
import { diagnose } from "./diagnosis";
import type { Diagnosis } from "./diagnosis";

export type WorkerResult = { report: Diagnosis } | { error: string };

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  let result: WorkerResult;
  try {
    result = { report: diagnose(await file.arrayBuffer()) };
  } catch {
    result = {
      error: "Die Datenbank lässt sich nicht lesen. Sie kann beschädigt, verschlüsselt oder in einem nicht unterstützten Format gespeichert sein.",
    };
  }
  self.postMessage(result);
};
