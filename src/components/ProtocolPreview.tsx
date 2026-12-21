import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import styles from "./ProtocolPreview.module.scss";

type Mark = "▶" | "✓" | "•";
type Line = { time: string; symbol: Mark; text: string } | { detail: string };

const symbolClass: Record<Mark, string> = {
  "▶": styles.start,
  "✓": styles.done,
  "•": styles.info,
};

// Lines of a real run on a test database (file name replaced by a neutral one). The script prints English only,
// so the excerpt is not translated: it shows what the script really outputs.
export const SAMPLE_RUN: Line[] = [
  { time: "22:30:04", symbol: "•", text: "Access engine: DAO 16.0" },
  { time: "22:30:05", symbol: "▶", text: "Verify: STOERUNG" },
  { detail: "Column names and types identical" },
  { detail: "Row count identical (3)" },
  { time: "22:30:05", symbol: "✓", text: "Verify: STOERUNG  all 3 rows identical  (0.0 s)" },
  { time: "22:30:05", symbol: "▶", text: "Place the repaired file" },
  { time: "22:30:05", symbol: "✓", text: "Place the repaired file  Orders_repaired.mdb  (0.0 s)" },
  { time: "22:30:05", symbol: "•", text: "──── Summary ────" },
  { detail: "Duration: 0.8 s" },
  { detail: "Repaired with the Access engine: everything was kept." },
];

/** Static excerpt of the script's console log, so people know what to expect. */
export function ProtocolPreview(): JSX.Element {
  const { t } = useTranslation();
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
      <figcaption className={styles.caption}>{t("protocol.caption")}</figcaption>
    </figure>
  );
}
