import type { JSX } from "react";
import { DownloadButton } from "./DownloadButton";
import styles from "./RepairPanel.module.scss";

export function RepairPanel(): JSX.Element {
  return (
    <section className={styles.panel} aria-labelledby="repair-heading">
      <h2 id="repair-heading">2. Datenbank reparieren</h2>
      <p className={styles.lead}>Das Windows-Skript repariert eine Kopie mit der Access-Engine, wie „Komprimieren und reparieren“, ergänzt fehlende Indizes und prüft jede Zeile gegen das Original. Dabei bleibt alles erhalten, das Original bleibt unverändert.</p>
      <DownloadButton />
      <ol className={styles.steps}>
        <li>Die <code>.cmd</code> neben die Datenbank legen.</li>
        <li>Access und das Programm schließen, das die Datenbank benutzt. Dann das Skript doppelklicken und die Datei wählen.</li>
        <li>Die Datei mit dem Zusatz <code>_repariert</code> in Access öffnen und einmal „Komprimieren und reparieren“.</li>
      </ol>
      <p className={styles.note}>
        Läuft unter Windows 10 und 11 ohne Installation. Für <code>.accdb</code> braucht es Access oder die Access Database Engine.
        Beim ersten Start warnt Windows eventuell: „Weitere Informationen“ und „Trotzdem ausführen“.
      </p>
    </section>
  );
}
