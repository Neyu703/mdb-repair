import type { JSX } from "react";
import { DownloadButton } from "./DownloadButton";
import styles from "./RepairPanel.module.scss";

export function RepairPanel(): JSX.Element {
  return (
    <section id="repair" className={styles.panel} aria-labelledby="repair-heading">
      <h2 id="repair-heading">Reparieren</h2>
      <p className={styles.lead}>
        Das Windows-Skript repariert eine Kopie mit der Access-Engine, wie „Komprimieren und reparieren“, und prüft jede Zeile gegen das Original. Das Original bleibt unverändert.
      </p>
      <DownloadButton />
      <ol className={styles.steps}>
        <li>Das Skript neben die Datenbank legen. Du kannst auch eine oder mehrere Dateien auf das Skript ziehen.</li>
        <li>
          Doppelklicken und im Menü wählen: <kbd>1</kbd> = reparieren, <kbd>2</kbd> = nur prüfen, <kbd>3</kbd> = alle im Ordner. Ist die Datenbank durch ein Kennwort geschützt, fragt das Skript danach.
        </li>
        <li>Die Datei mit dem Zusatz <code>_repariert</code> in Access öffnen und einmal „Komprimieren und reparieren“ ausführen.</li>
      </ol>
      <p className={styles.note}>Schließe vorher Access und das Programm, das die Datenbank nutzt. Sonst fragt das Skript nach.</p>
    </section>
  );
}
