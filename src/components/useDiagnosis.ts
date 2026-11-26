import { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { validateFile } from "../core/validateFile";
import type { WorkerResult } from "../core/diagnosis.worker";
import { cleared, failed, selectScan, started, succeeded } from "../store/diagnosis";
import type { AppDispatch, FileInfo, ScanState } from "../store/diagnosis";

export const WORKER_FAILED = "Die Prüfung im Browser ließ sich nicht starten. Lade die Seite neu oder nimm direkt das Windows-Skript.";

export function createDiagnosisWorker(): Worker {
  return new Worker(new URL("../core/diagnosis.worker.ts", import.meta.url), { type: "module" });
}

/** Runs the diagnosis in a worker so a large file never blocks the page; only the latest file counts. */
export function useDiagnosis(createWorker: () => Worker = createDiagnosisWorker): {
  scan: ScanState;
  scanFile: (file: File) => void;
  clear: () => void;
} {
  const scan = useSelector(selectScan);
  const dispatch = useDispatch<AppDispatch>();
  const workerRef = useRef<Worker | null>(null);

  function stop(): void {
    workerRef.current?.terminate();
    workerRef.current = null;
  }

  useEffect(() => stop, []);

  function scanFile(file: File): void {
    stop();
    const info: FileInfo = { name: file.name, size: file.size, modified: file.lastModified };
    const invalid = validateFile(file);
    if (invalid) {
      dispatch(failed({ file: info, error: invalid }));
      return;
    }
    dispatch(started(info));
    try {
      const worker = createWorker();
      workerRef.current = worker;
      worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
        if (workerRef.current !== worker) return;
        stop();
        dispatch("report" in data ? succeeded({ file: info, report: data.report }) : failed({ file: info, error: data.error }));
      };
      worker.onerror = () => {
        if (workerRef.current !== worker) return;
        stop();
        dispatch(failed({ file: info, error: WORKER_FAILED }));
      };
      worker.postMessage(file);
    } catch {
      stop();
      dispatch(failed({ file: info, error: WORKER_FAILED }));
    }
  }

  function clear(): void {
    stop();
    dispatch(cleared());
  }

  return { scan, scanFile, clear };
}
