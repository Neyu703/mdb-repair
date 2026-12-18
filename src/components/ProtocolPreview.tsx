import type { JSX } from "react";
import styles from "./ProtocolPreview.module.scss";

type Mark = "▶" | "✓" | "•";
type Line = { time: string; symbol: Mark; text: string } | { detail: string };

const symbolClass: Record<Mark, string> = {
  "▶": styles.start,
  "✓": styles.done,
  "•": styles.info,
};

// Lines of a real run on a test database (file name replaced by a neutral one)
export const SAMPLE_RUN: Line[] = [
  { time: "22:30:04", symbol: "•", text: "Access-Engine: DAO 16.0" },
  { time: "22:30:05", symbol: "▶", text: "Prüfen: STOERUNG" },
  { detail: "Spaltennamen und -typen gleich" },
  { detail: "Zeilenzahl gleich (3)" },
  { time: "22:30:05", symbol: "✓", text: "Prüfen: STOERUNG  alle 3 Zeilen identisch  (0,0 s)" },
  { time: "22:30:05", symbol: "▶", text: "Reparierte Datei ablegen" },
  { time: "22:30:05", symbol: "✓", text: "Reparierte Datei ablegen  Aufträge_repariert.mdb  (0,0 s)" },
  { time: "22:30:05", symbol: "✓", text: "Fertig in 0,8 s" },
  { detail: "Repariert mit der Access-Engine: Es ist alles erhalten geblieben." },
];

/** Static excerpt of the script's console log, so people know what to expect. */
export function ProtocolPreview(): JSX.Element {
  return (
    <figure className={styles.figure}>
      <pre className={styles.log} tabIndex={0}>
        {SAMPLE_RUN.map((line, index) =>
          "detail" in line ? (
            <span key={index} className={styles.detail}>{line.detail}{"\n"}</span>
          ) : (
            <span key={index}>
              <span className={styles.time}>{line.time}</span> <span className={symbolClass[line.symbol]}>{line.symbol}</span> {line.text}{"\n"}
            </span>
          ),
        )}
      </pre>
      <figcaption className={styles.caption}>So sieht ein Lauf aus</figcaption>
    </figure>
  );
}
