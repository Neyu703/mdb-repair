import "./browserGlobals";
import { message } from "./message";
import { headerFindings, isEncrypted } from "./checks/header";
import { diagnose, openDatabase, unreadableFindings } from "./diagnosis";
import type { OnProgress } from "./diagnosis";
import { explainError } from "./readErrors";
import { DEFAULT_OPTIONS, sortFindings } from "./report";
import type { CheckOptions, ExportRequest, ExportResponse, WorkerRequest, WorkerResult } from "./report";
import { exportRows } from "./rescue";
import { errorText } from "./text";

export type { WorkerResult } from "./report";

export const UNREADABLE = message("worker.unreadable");
export const PASSWORD_NEEDED = message("worker.passwordNeeded");
export const PASSWORD_WRONG = message("worker.passwordWrong");

/** An encrypted file that fails for want of the right password, as opposed to damage or an unknown encryption. */
function passwordResult(bytes: Uint8Array, error: unknown, password: string | undefined): WorkerResult | null {
  if (!isEncrypted(bytes) || explainError(errorText(error)).key !== "readError.password") return null;
  return {
    error: password ? PASSWORD_WRONG : PASSWORD_NEEDED,
    findings: sortFindings(headerFindings(bytes)),
    password: password ? "wrong" : "needed",
  };
}

export async function handleFile(
  file: Blob,
  options: CheckOptions = DEFAULT_OPTIONS,
  password?: string,
  onProgress?: OnProgress,
): Promise<WorkerResult> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { error: UNREADABLE, findings: [] };
  }
  try {
    return { report: diagnose(bytes, options, password, onProgress) };
  } catch (error) {
    return passwordResult(bytes, error, password) ?? { error: UNREADABLE, findings: unreadableFindings(bytes, error) };
  }
}

export async function handleExport({ file, fileName, tables, zip, delimiter, password }: ExportRequest): Promise<ExportResponse> {
  try {
    const reader = openDatabase(await file.arrayBuffer(), password);
    return { exported: exportRows(reader, fileName, tables, delimiter, zip) };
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
