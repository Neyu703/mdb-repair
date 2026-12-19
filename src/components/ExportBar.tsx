import { useState } from "react";
import type { JSX } from "react";
import { Button, StatusPill } from "@neyu703/react-lib";
import { downloadText } from "./download";
import { exportName, reportJson, reportText } from "./exportReport";
import type { ExportInput } from "./exportReport";
import styles from "./Report.module.scss";

type CopyState = "idle" | "copied" | "failed";

/** Download the report as text or JSON, or copy the text, e.g. for a support ticket. */
export function ExportBar(input: ExportInput): JSX.Element {
  const [copy, setCopy] = useState<CopyState>("idle");

  async function copyText(): Promise<void> {
    try {
      await navigator.clipboard.writeText(reportText(input));
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className={styles.export} role="group" aria-label="Bericht exportieren">
      <Button size="small" onClick={() => downloadText(exportName(input.file.name, "txt"), reportText(input), "text/plain")}>
        Bericht als Text
      </Button>
      <Button size="small" onClick={() => downloadText(exportName(input.file.name, "json"), reportJson(input), "application/json")}>
        Bericht als JSON
      </Button>
      <Button size="small" onClick={() => void copyText()}>
        Kopieren
      </Button>
      {copy !== "idle" && (
        <StatusPill live tone={copy === "copied" ? "ok" : "fail"}>
          {copy === "copied" ? "In die Zwischenablage kopiert" : "Kopieren nicht möglich"}
        </StatusPill>
      )}
    </div>
  );
}
