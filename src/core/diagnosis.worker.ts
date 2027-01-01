// Runs the Rust core (rust/, built into src/wasm/pkg) off the page's thread.
import init, { diagnose, exportRows } from "../wasm/pkg/mdb_core";
import { message } from "./message";
import { CHECK_IDS, DEFAULT_OPTIONS } from "./report";
import type { CheckOptions, ExportRequest, ExportResponse, ExportedTable, Progress, RowExport, WorkerRequest, WorkerResult } from "./report";

export type { WorkerResult } from "./report";

export type OnProgress = (progress: Progress) => void;

export const UNREADABLE = message("worker.unreadable");

export async function handleFile(
  file: Blob,
  options: CheckOptions = DEFAULT_OPTIONS,
  password?: string,
  onProgress?: OnProgress,
): Promise<WorkerResult> {
  try {
    await init();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const enabled = new Uint8Array(CHECK_IDS.map((id) => Number(options.enabled[id])));
    const report = diagnose(bytes, enabled, options.rowLimit, password, (done: number, total: number, table: string) =>
      onProgress?.({ done, total, table }),
    );
    return JSON.parse(report) as WorkerResult;
  } catch {
    // The file cannot be loaded, or the core ran out of memory
    return { error: UNREADABLE, findings: [] };
  }
}

type CoreExport = { tables: string; download: RowExport["download"] };

export async function handleExport({ file, fileName, tables, zip, delimiter, password }: ExportRequest): Promise<ExportResponse> {
  try {
    await init();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const exported = exportRows(bytes, fileName, tables, zip, delimiter, password) as CoreExport;
    return { exported: { download: exported.download, tables: JSON.parse(exported.tables) as ExportedTable[] } };
  } catch {
    return { failed: true };
  }
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  if ("kind" in data) {
    self.postMessage(await handleExport(data));
    return;
  }
  const progress: OnProgress = (value) => self.postMessage({ progress: value });
  self.postMessage(await handleFile(data.file, data.options, data.password, progress));
};
