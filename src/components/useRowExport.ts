import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ExportResponse, ExportedTable, WorkerRequest } from "../core/report";
import { download } from "./download";
import { createDiagnosisWorker } from "./useDiagnosis";
import type { FileSource } from "./useDiagnosis";

export type RowExportState =
  | { status: "idle" }
  | { status: "busy"; target: string }
  | { status: "done"; target: string; tables: ExportedTable[] }
  | { status: "failed"; target: string };

/** Marks the export of all tables; no table can have this name. */
export const ALL_TABLES = "";

/** Writes tables of the checked file to CSV in a worker of its own, one export at a time. */
export function useRowExport(
  source: () => FileSource | null,
  createWorker: () => Worker = createDiagnosisWorker,
): { state: RowExportState; exportTables: (target: string, tables: string[]) => void } {
  const { i18n } = useTranslation();
  const [state, setState] = useState<RowExportState>({ status: "idle" });
  const workerRef = useRef<Worker | null>(null);

  function stop(): void {
    workerRef.current?.terminate();
    workerRef.current = null;
  }

  useEffect(() => stop, []);

  function exportTables(target: string, tables: string[]): void {
    const current = source();
    if (!current) return;
    stop();
    setState({ status: "busy", target });
    const fail = (): void => {
      stop();
      setState({ status: "failed", target });
    };
    try {
      const worker = createWorker();
      workerRef.current = worker;
      worker.onmessage = ({ data }: MessageEvent<ExportResponse>) => {
        if (!("exported" in data)) {
          fail();
          return;
        }
        stop();
        const { download: result, tables: exported } = data.exported;
        if (result) download(result.name, new Uint8Array(result.data), result.type);
        setState({ status: "done", target, tables: exported });
      };
      worker.onerror = fail;
      worker.postMessage({
        kind: "export",
        file: current.file,
        fileName: current.file.name,
        tables,
        zip: target === ALL_TABLES,
        // Excel splits on the semicolon where the comma is the decimal mark
        delimiter: i18n.language.startsWith("de") ? ";" : ",",
        password: current.password,
      } satisfies WorkerRequest);
    } catch {
      fail();
    }
  }

  return { state, exportTables };
}
