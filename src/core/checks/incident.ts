import type { Finding, IncidentTable, TableReport } from "../report";
import { finding } from "./types";
import type { Check, CheckContext, CheckOutput } from "./types";

// Known case of the incident program: Access reports "Id ist in dieser Tabelle kein Index" for STOERUNG.
// The browser cannot read indexes, so this only says what the repair script does about it.
const INCIDENT = "STOERUNG";

export function findIncidentTable(tables: TableReport[]): IncidentTable {
  const incident = tables.find(({ name }) => name.toUpperCase() === INCIDENT);
  if (!incident) return "absent";
  return incident.columns.some((name) => name.toUpperCase() === "ID") ? "with-id" : "without-id";
}

const NOTES: Record<IncidentTable, Finding[]> = {
  absent: [],
  "with-id": [
    finding("incident", "info", "Tabelle STOERUNG erkannt", "Meldet Access „Id ist in dieser Tabelle kein Index“, legt das Reparaturskript diesen Index auf der Spalte ID neu an.", { table: INCIDENT }),
  ],
  "without-id": [
    finding("incident", "warning", "STOERUNG ohne Spalte ID", "Das Störungsprogramm erwartet den Index Id auf der Spalte ID. Ohne die Spalte kann das Reparaturskript ihn nicht anlegen, das Programm meldet dann weiter „Id ist in dieser Tabelle kein Index“.", { table: INCIDENT }),
  ],
};

function run({ tables }: CheckContext): CheckOutput {
  const incidentTable = findIncidentTable(tables);
  return { incidentTable, findings: NOTES[incidentTable] };
}

export const incidentCheck: Check = { id: "incident", run };
