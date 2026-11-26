import type { JSX } from "react";

export const SCRIPT_NAME = "MDB_reparieren.cmd";

/** Download link for the repair script, styled like a react-lib primary button. */
export function DownloadButton(): JSX.Element {
  return (
    <a className="button button-primary" href={`${import.meta.env.BASE_URL}${SCRIPT_NAME}`} download>
      Reparaturskript herunterladen
    </a>
  );
}
