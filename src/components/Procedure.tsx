import type { JSX } from "react";
import { ProtocolPreview } from "./ProtocolPreview";
import styles from "./Procedure.module.scss";

/** What a repair run looks like and does, below the check area; no card, it only explains. */
export function Procedure(): JSX.Element {
  return (
    <section className={styles.procedure} aria-labelledby="procedure-heading">
      <h2 id="procedure-heading">So läuft die Reparatur ab</h2>
      <ProtocolPreview />
      <details className={styles.details}>
        <summary>Was das Skript genau macht</summary>
        <ol>
          <li>Prüft den freien Platz und legt eine Kopie in <code>%TEMP%</code> an, per SHA-256 gegen das Original abgeglichen.</li>
          <li>Liest Tabellen, Zeilenzahlen, Indizes und Abfragen. Verknüpfte Tabellen meldet es, prüft sie aber nicht.</li>
          <li>Komprimiert die Kopie mit der Access-Engine, dasselbe wie „Komprimieren und reparieren“. Verwirft sie dabei beschädigte Datensätze, geht es auf den Notfallweg.</li>
          <li>Notfallweg: legt eine neue Datei an und kopiert Tabellen, Zeilen und Indizes, dazu Feldeigenschaften, Beziehungen, Abfragen und verknüpfte Tabellen.</li>
          <li>Legt bei <code>STOERUNG</code> den Index <code>Id</code> an, falls er fehlt.</li>
          <li>Vergleicht Spalten, Zeilenzahl und eine Prüfsumme jeder Zeile mit dem Original.</li>
          <li>Legt die Datei erst danach neben das Original.</li>
        </ol>
      </details>
      <details className={styles.details}>
        <summary>Was verloren gehen kann</summary>
        <p>
          Auf dem Hauptweg nichts. Nur auf dem Notfallweg fehlen Formulare, Berichte, Makros und VBA, ebenso Spalten ohne Gegenstück (etwa Mehrwertfelder) und ohne Access-Engine die verknüpften Tabellen. Das Skript nennt alles einzeln und fragt vorher nach.
        </p>
        <p>Schreibt ein Programm weiter ins Original, fehlen in der Kopie alle späteren Einträge.</p>
      </details>
    </section>
  );
}
