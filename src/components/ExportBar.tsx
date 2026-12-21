import { useState } from "react";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Button, StatusPill } from "@neyu703/react-lib";
import { downloadText } from "./download";
import { exportName, reportJson, reportText } from "./exportReport";
import type { ExportInput } from "./exportReport";
import styles from "./Report.module.scss";

type CopyState = "idle" | "copied" | "failed";

/** Download the report as text or JSON, or copy the text, e.g. for a support ticket. */
export function ExportBar(input: ExportInput): JSX.Element {
  const { t } = useTranslation();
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
    <div className={styles.export} role="group" aria-label={t("export.group")}>
      <Button size="small" onClick={() => downloadText(exportName(input.file.name, "txt"), reportText(input), "text/plain")}>
        {t("export.asText")}
      </Button>
      <Button size="small" onClick={() => downloadText(exportName(input.file.name, "json"), reportJson(input), "application/json")}>
        {t("export.asJson")}
      </Button>
      <Button size="small" onClick={() => void copyText()}>
        {t("export.copy")}
      </Button>
      {copy !== "idle" && (
        <StatusPill live tone={copy === "copied" ? "ok" : "fail"}>
          {copy === "copied" ? t("export.copied") : t("export.copyFailed")}
        </StatusPill>
      )}
    </div>
  );
}
