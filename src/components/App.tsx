import type { JSX } from "react";
import { DiagnosisPanel } from "./DiagnosisPanel";
import { RepairPanel } from "./RepairPanel";
import styles from "./App.module.scss";

export function App({ createWorker }: { createWorker?: () => Worker }): JSX.Element {
  return (
    <main className={`container ${styles.page}`}>
      <header className={styles.header}>
        <h1>Access-Datenbank reparieren</h1>
        <p>Für Access-Dateien, die sich nicht mehr öffnen lassen, etwa mit „… ist in dieser Tabelle kein Index“.</p>
      </header>
      <div className={styles.panels}>
        <DiagnosisPanel createWorker={createWorker} />
        <RepairPanel />
      </div>
    </main>
  );
}
