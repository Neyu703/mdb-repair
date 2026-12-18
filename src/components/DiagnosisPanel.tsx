import { useRef, useState } from "react";
import type { DragEvent, JSX } from "react";
import { Button, Loading, SkeletonLines } from "@neyu703/react-lib";
import { Report } from "./Report";
import { useDiagnosis } from "./useDiagnosis";
import type { FileInfo } from "../store/diagnosis";
import styles from "./DiagnosisPanel.module.scss";

export const MULTIPLE_FILES = "Bitte nur eine Datenbank auf einmal ablegen.";

export function describeFile({ size, modified }: FileInfo): string {
  const megabytes = (size / 1024 / 1024).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const date = new Date(modified).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
  return `${megabytes} MB · geändert ${date}`;
}

export function DiagnosisPanel({ createWorker }: { createWorker?: () => Worker }): JSX.Element {
  const { scan, scanFile, clear } = useDiagnosis(createWorker);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  function drop(event: DragEvent): void {
    event.preventDefault();
    setDragging(false);
    const files = event.dataTransfer.files;
    if (files.length !== 1) {
      setDropError(files.length > 1 ? MULTIPLE_FILES : null);
      return;
    }
    setDropError(null);
    scanFile(files[0]);
  }

  return (
    <section className={styles.panel} aria-labelledby="diagnosis-heading">
      <h2 id="diagnosis-heading">Prüfen</h2>
      <p className={styles.lead}>Zeigt, ob sich alle Daten lesen lassen und was die Datei enthält. Die Datei bleibt auf deinem Gerät.</p>
      <div
        className={[styles.drop, dragging && styles.dropActive, dropError && styles.dropInvalid].filter(Boolean).join(" ")}
        data-testid="drop-zone"
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={drop}
      >
        <p className={styles.dropText}>Datenbank (.mdb, .accdb) hier ablegen</p>
        <input
          ref={inputRef}
          type="file"
          accept=".mdb,.accdb"
          aria-label="Access-Datenbank auswählen"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            setDropError(null);
            if (file) scanFile(file);
          }}
        />
        <Button onClick={() => inputRef.current?.click()}>
          Datei auswählen
        </Button>
      </div>
      {dropError && <p className={styles.error} role="alert"><span aria-hidden="true">✕ </span>{dropError}</p>}

      {scan.status !== "idle" && (
        <div className={styles.result}>
          <div className={styles.resultHeader}>
            <div className={styles.fileInfo}>
              <span className={styles.fileLabel}>Ausgewählte Datei</span>
              <strong className={styles.fileName}>{scan.file.name}</strong>
              <span className={styles.fileMeta}>{describeFile(scan.file)}</span>
            </div>
            <Button size="small" onClick={clear}>
              {scan.status === "reading" ? "Abbrechen" : "Zurücksetzen"}
            </Button>
          </div>
          <Loading loading={scan.status === "reading"} label="Datenbank wird gelesen …" fallback={<SkeletonLines lines={4} />}>
            {scan.status === "ready" && <Report report={scan.report} />}
            {scan.status === "failed" && <p className={styles.error} role="alert"><span aria-hidden="true">✕ </span>{scan.error}</p>}
          </Loading>
        </div>
      )}
    </section>
  );
}
