import { useRef, useState } from "react";
import type { DragEvent, JSX } from "react";
import { useTranslation } from "react-i18next";
import { Button, Loading, ProgressBar, SkeletonLines } from "@neyu703/react-lib";
import type { Progress } from "../core/report";
import { sameOptions } from "../store/options";
import { FailedReport } from "./FailedReport";
import { OptionsPanel } from "./OptionsPanel";
import { Report } from "./Report";
import { describeFile } from "./format";
import { useDiagnosis } from "./useDiagnosis";
import styles from "./DiagnosisPanel.module.scss";

function OptionsChanged({ onRescan }: { onRescan: () => void }): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className={styles.changed} role="status">
      <p>{t("diagnosis.optionsChanged")}</p>
      <Button size="small" variant="primary" onClick={onRescan}>
        {t("diagnosis.rescan")}
      </Button>
    </div>
  );
}

function ScanProgress({ done, total, table }: Progress): JSX.Element {
  const { t } = useTranslation();
  const label = t("diagnosis.progress", { current: done + 1, total, table });
  return (
    <div className={styles.progress}>
      <ProgressBar value={(done / total) * 100} label={label} />
      <p>{label}</p>
    </div>
  );
}

export function DiagnosisPanel({ createWorker }: { createWorker?: () => Worker }): JSX.Element {
  const { t } = useTranslation();
  const { scan, options, scanFile, rescan, unlock, clear, source } = useDiagnosis(createWorker);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [multipleFiles, setMultipleFiles] = useState(false);

  function drop(event: DragEvent): void {
    event.preventDefault();
    setDragging(false);
    const files = event.dataTransfer.files;
    if (files.length !== 1) {
      setMultipleFiles(files.length > 1);
      return;
    }
    setMultipleFiles(false);
    scanFile(files[0]);
  }

  return (
    <section className={styles.panel} aria-labelledby="diagnosis-heading">
      <h2 id="diagnosis-heading">{t("diagnosis.heading")}</h2>
      <p className={styles.lead}>{t("diagnosis.lead")}</p>
      <div
        className={[styles.drop, dragging && styles.dropActive, multipleFiles && styles.dropInvalid].filter(Boolean).join(" ")}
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
        <p className={styles.dropText}>{t("diagnosis.drop")}</p>
        <input
          ref={inputRef}
          type="file"
          accept=".mdb,.accdb"
          aria-label={t("diagnosis.chooseLabel")}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            setMultipleFiles(false);
            if (file) scanFile(file);
          }}
        />
        <Button onClick={() => inputRef.current?.click()}>
          {t("diagnosis.choose")}
        </Button>
      </div>
      {multipleFiles && <p className={styles.error} role="alert"><span aria-hidden="true">✕ </span>{t("diagnosis.multiple")}</p>}
      <OptionsPanel />

      {scan.status !== "idle" && (
        <div className={styles.result}>
          <div className={styles.resultHeader}>
            <div className={styles.fileInfo}>
              <span className={styles.fileLabel}>{t("diagnosis.selected")}</span>
              <strong className={styles.fileName}>{scan.file.name}</strong>
              <span className={styles.fileMeta}>{describeFile(scan.file)}</span>
            </div>
            <Button size="small" onClick={clear}>
              {scan.status === "reading" ? t("diagnosis.cancel") : t("diagnosis.reset")}
            </Button>
          </div>
          {scan.status !== "reading" && !sameOptions(scan.options, options) && <OptionsChanged onRescan={rescan} />}
          {scan.status === "reading" && scan.progress && <ScanProgress {...scan.progress} />}
          <Loading loading={scan.status === "reading"} label={t("diagnosis.reading")} fallback={<SkeletonLines lines={4} />}>
            {scan.status === "ready" && (
              <Report file={scan.file} options={scan.options} report={scan.report} source={source} createWorker={createWorker} />
            )}
            {scan.status === "failed" && (
              <FailedReport error={scan.error} findings={scan.findings} password={scan.password} onPassword={unlock} />
            )}
          </Loading>
        </div>
      )}
    </section>
  );
}
