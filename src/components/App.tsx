import { useEffect, useRef, useState } from "react";
import type { DragEvent, JSX } from "react";
import { useDispatch, useSelector } from "react-redux";
import { validateFile } from "../core/validateFile";
import type { Diagnosis } from "../core/diagnosis";
import type { WorkerResult } from "../core/diagnosis.worker";
import { cleared, failed, started, succeeded } from "../store/diagnosis";
import type { RootState } from "../store/diagnosis";

const incidentMessages: Record<Diagnosis["incidentId"], string> = {
  "no-table": "Unter den lokalen Tabellen wurde keine Tabelle STOERUNG gefunden.",
  missing: "STOERUNG ist lesbar, enthält aber keine Spalte ID.",
  present: "Die Spalte STOERUNG.ID ist vorhanden. Ob der Index Id existiert, lässt sich im Browser nicht prüfen.",
  unreadable: "Die Tabellenstruktur von STOERUNG lässt sich nicht lesen.",
};

function Report({ report }: { report: Diagnosis }): JSX.Element {
  const count = report.tables.length;
  return (
    <>
      <h3>{count} {count === 1 ? "lokale Tabelle" : "lokale Tabellen"} gefunden</h3>
      <p>{incidentMessages[report.incidentId]}</p>
      {count > 0 && (
        <ul className="tables">
          {report.tables.map(({ name, metadata }) => (
            <li key={name}>
              {metadata ? (
                <details>
                  <summary><strong>{name}</strong><span>{metadata.rows.toLocaleString("de-DE")} {metadata.rows === 1 ? "Zeile" : "Zeilen"} laut Tabellenkopf</span></summary>
                  <p>{metadata.columns.join(", ")}</p>
                </details>
              ) : (
                <p><strong>{name}</strong> <span>Tabellenstruktur nicht lesbar</span></p>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function App(): JSX.Element {
  const scan = useSelector((state: RootState) => state);
  const dispatch = useDispatch();
  const inputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => () => workerRef.current?.terminate(), []);

  function stopScan(): void {
    workerRef.current?.terminate();
    workerRef.current = null;
  }

  function scanFile(file: File): void {
    stopScan();
    const name = file.name;
    const invalidFile = validateFile(file);
    if (invalidFile) {
      dispatch(failed({ name, error: invalidFile }));
      return;
    }
    dispatch(started(name));

    function reportWorkerError(): void {
      stopScan();
      dispatch(failed({ name, error: "Die Browserdiagnose konnte nicht gestartet werden. Lade die Seite neu oder verwende das Windows-Skript." }));
    }

    try {
      const worker = new Worker(new URL("../core/diagnosis.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;
      worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
        if (workerRef.current !== worker) return;
        stopScan();
        dispatch("report" in data
          ? succeeded({ name, report: data.report })
          : failed({ name, error: data.error }));
      };
      worker.onerror = () => {
        if (workerRef.current === worker) reportWorkerError();
      };
      worker.postMessage(file);
    } catch {
      reportWorkerError();
    }
  }

  function dropFile(event: DragEvent): void {
    event.preventDefault();
    setDragging(false);
    const files = event.dataTransfer.files;
    if (files.length > 1) {
      stopScan();
      dispatch(failed({ name: "Mehrere Dateien", error: "Wähle jeweils eine Datenbank für die Diagnose." }));
      return;
    }
    const [file] = files;
    if (file) scanFile(file);
  }

  return (
    <main className="workbench">
      <header className="page-header">
        <span className="product-name">MDB-Reparatur</span>
        <h1>Access-Datenbank prüfen</h1>
        <p>Öffne eine MDB- oder ACCDB-Datei, um ihre Tabellenstruktur zu prüfen. Die Datei bleibt auf deinem Gerät.</p>
      </header>
      <div className="workspace">
        <section aria-labelledby="diagnosis-heading" className="diagnosis">
          <h2 id="diagnosis-heading">Datei prüfen</h2>
          <div
            className={dragging ? "file-drop file-drop--active" : "file-drop"}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={dropFile}
          >
            <span className="database-symbol" aria-hidden="true" />
            <p>Datenbank hier ablegen</p>
            <input
              ref={inputRef}
              type="file"
              accept=".mdb,.accdb"
              aria-label="Access-Datenbank"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) scanFile(file);
              }}
            />
            <button className="primary" type="button" onClick={() => inputRef.current?.click()}>Datei auswählen</button>
          </div>
          {scan.status !== "idle" && (
            <div className="result">
              <div className="result-header">
                <strong>{scan.name}</strong>
                <button type="button" onClick={() => { stopScan(); dispatch(cleared()); }}>
                  {scan.status === "reading" ? "Abbrechen" : "Zurücksetzen"}
                </button>
              </div>
              <div role="status">
                {scan.status === "reading" && <p>Tabellenstruktur wird gelesen …</p>}
                {scan.status === "ready" && <Report report={scan.report} />}
              </div>
              {scan.status === "failed" && <p className="error" role="alert">{scan.error}</p>}
            </div>
          )}
        </section>
        <aside className="repair" aria-labelledby="repair-heading">
          <h2 id="repair-heading">Datenbank reparieren</h2>
          <p>Das Windows-Skript baut Tabellen und Indizes in einer neuen Datei auf. Das Original bleibt erhalten.</p>
          <a className="download" href={`${import.meta.env.BASE_URL}MDB_reparieren.cmd`} download>
            Reparaturskript herunterladen <span aria-hidden="true">↓</span>
          </a>
          <ol>
            <li>Speichere die <code>.cmd</code>-Datei neben der Datenbank.</li>
            <li>Schließe Access und das Programm, das die Datenbank verwendet. Starte dann das Skript per Doppelklick und wähle die Datei.</li>
            <li>Öffne die Datei mit dem Zusatz <code>_repariert</code> in Access.</li>
          </ol>
          <p className="repair-note">Für ACCDB ist Access oder die Access Database Engine nötig. Abfragen, Formulare und Beziehungen werden bei der Reparatur nicht übernommen.</p>
        </aside>
      </div>
    </main>
  );
}
