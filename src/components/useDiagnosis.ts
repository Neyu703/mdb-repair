import { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { validateFile } from "../core/validateFile";
import type { CheckOptions, WorkerRequest, WorkerResult } from "../core/report";
import { cleared, failed, selectScan, started, succeeded } from "../store/diagnosis";
import type { AppDispatch, FileInfo, ScanState } from "../store/diagnosis";
import { selectOptions } from "../store/options";

export const WORKER_FAILED = "Die Prüfung im Browser ließ sich nicht starten. Lade die Seite neu oder nimm direkt das Windows-Skript.";

export function createDiagnosisWorker(): Worker {
  return new Worker(new URL("../core/diagnosis.worker.ts", import.meta.url), { type: "module" });
}

/** Runs the diagnosis in a worker so a large file never blocks the page; only the latest file counts. */
export function useDiagnosis(createWorker: () => Worker = createDiagnosisWorker): {
  scan: ScanState;
  options: CheckOptions;
  scanFile: (file: File) => void;
  rescan: () => void;
  clear: () => void;
} {
  const scan = useSelector(selectScan);
  const options = useSelector(selectOptions);
  const dispatch = useDispatch<AppDispatch>();
  const workerRef = useRef<Worker | null>(null);
  // The File itself stays out of the store (not serialisable); it is only needed to scan again
  const fileRef = useRef<File | null>(null);

  function stop(): void {
    workerRef.current?.terminate();
    workerRef.current = null;
  }

  useEffect(() => stop, []);

  function scanFile(file: File): void {
    stop();
    fileRef.current = file;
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
      worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
        if (workerRef.current !== worker) return;
        stop();
        dispatch("report" in data ? succeeded({ ...scanned, report: data.report }) : failed({ ...scanned, ...data }));
      };
      worker.onerror = () => {
        if (workerRef.current !== worker) return;
        stop();
        dispatch(failed({ ...scanned, error: WORKER_FAILED, findings: [] }));
      };
      worker.postMessage({ file, options } satisfies WorkerRequest);
    } catch {
      stop();
      dispatch(failed({ ...scanned, error: WORKER_FAILED, findings: [] }));
    }
  }

  /** Scans the last file again with the current options. */
  function rescan(): void {
    if (fileRef.current) scanFile(fileRef.current);
  }

  function clear(): void {
    stop();
    fileRef.current = null;
    dispatch(cleared());
  }

  return { scan, options, scanFile, rescan, clear };
}
