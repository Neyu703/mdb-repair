import { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { message } from "../core/message";
import { validateFile } from "../core/validateFile";
import type { CheckOptions, CheckResponse, WorkerRequest } from "../core/report";
import { cleared, failed, progressed, selectScan, started, succeeded } from "../store/diagnosis";
import type { AppDispatch, FileInfo, ScanState } from "../store/diagnosis";
import { selectOptions } from "../store/options";

export type FileSource = { file: File; password?: string };

export const WORKER_FAILED = message("diagnosis.workerFailed");

export function createDiagnosisWorker(): Worker {
  return new Worker(new URL("../core/diagnosis.worker.ts", import.meta.url), { type: "module" });
}

/** Runs the diagnosis in a worker so a large file never blocks the page; only the latest file counts. */
export function useDiagnosis(createWorker: () => Worker = createDiagnosisWorker): {
  scan: ScanState;
  options: CheckOptions;
  scanFile: (file: File) => void;
  rescan: () => void;
  unlock: (password: string) => void;
  clear: () => void;
  source: () => FileSource | null;
} {
  const scan = useSelector(selectScan);
  const options = useSelector(selectOptions);
  const dispatch = useDispatch<AppDispatch>();
  const workerRef = useRef<Worker | null>(null);
  // The File and its password stay out of the store (not serialisable, secret); needed to scan or export again
  const sourceRef = useRef<FileSource | null>(null);

  function stop(): void {
    workerRef.current?.terminate();
    workerRef.current = null;
  }

  useEffect(() => stop, []);

  function start(file: File, password?: string): void {
    stop();
    sourceRef.current = { file, password };
    const scanned = { file: { name: file.name, size: file.size, modified: file.lastModified } satisfies FileInfo, options };
    const invalid = validateFile(file);
    if (invalid) {
      dispatch(failed({ ...scanned, error: invalid, findings: [] }));
      return;
    }
    dispatch(started(scanned));
    try {
      const worker = createWorker();
      workerRef.current = worker;
      worker.onmessage = ({ data }: MessageEvent<CheckResponse>) => {
        if (workerRef.current !== worker) return;
        if ("progress" in data) {
          dispatch(progressed(data.progress));
          return;
        }
        stop();
        dispatch("report" in data ? succeeded({ ...scanned, report: data.report }) : failed({ ...scanned, ...data }));
      };
      worker.onerror = () => {
        if (workerRef.current !== worker) return;
        stop();
        dispatch(failed({ ...scanned, error: WORKER_FAILED, findings: [] }));
      };
      worker.postMessage((password ? { file, options, password } : { file, options }) satisfies WorkerRequest);
    } catch {
      stop();
      dispatch(failed({ ...scanned, error: WORKER_FAILED, findings: [] }));
    }
  }

  const scanFile = (file: File): void => start(file);

  /** Scans the last file again with the current options. */
  function rescan(): void {
    if (sourceRef.current) start(sourceRef.current.file, sourceRef.current.password);
  }

  /** Scans the last file again with a password for its encryption. */
  function unlock(password: string): void {
    if (sourceRef.current) start(sourceRef.current.file, password);
  }

  function clear(): void {
    stop();
    sourceRef.current = null;
    dispatch(cleared());
  }

  return { scan, options, scanFile, rescan, unlock, clear, source: () => sourceRef.current };
}
