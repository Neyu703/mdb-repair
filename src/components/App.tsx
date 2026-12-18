import type { JSX } from "react";
import { DiagnosisPanel } from "./DiagnosisPanel";
import { Procedure } from "./Procedure";
import { RepairPanel } from "./RepairPanel";
import styles from "./App.module.scss";

export const REPOSITORY_URL = "https://github.com/Neyu703/mdb-repair";

export function App({ createWorker }: { createWorker?: () => Worker }): JSX.Element {
  return (
    <main className={`container ${styles.page}`}>
      <header className={styles.header}>
        <h1>Access-Datenbank reparieren</h1>
        <p className={styles.message}>
          <span className={styles.messageLabel}>Access meldet:</span> <code>„Id“ ist in dieser Tabelle kein Index.</code>
        </p>
        <p className={styles.purpose}>Du prüfst die Datei im Browser und reparierst sie mit einem Windows-Skript. Das Original bleibt unverändert.</p>
      </header>
      <div className={styles.panels}>
        <div className={styles.check}>
          <DiagnosisPanel createWorker={createWorker} />
        </div>
        <div className={styles.repair}>
          <RepairPanel />
        </div>
        <div className={styles.procedure}>
          <Procedure />
        </div>
      </div>
      <footer className={styles.footer}>
        <p>Läuft unter Windows 10 und 11 ohne Installation. Für <code>.accdb</code> braucht es Access oder die kostenlose Access Database Engine.</p>
        <p>Beim ersten Start warnt Windows eventuell (SmartScreen): „Weitere Informationen → Trotzdem ausführen“.</p>
        <p><a href={REPOSITORY_URL}>Quelltext auf GitHub</a></p>
      </footer>
    </main>
  );
}
