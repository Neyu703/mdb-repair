import { CHECK_IDS } from "../report";
import type { CheckId } from "../report";
import { columnsCheck } from "./columns";
import { headerCheck } from "./header";
import { incidentCheck } from "./incident";
import { keysCheck } from "./keys";
import { namesCheck } from "./names";
import { objectsCheck } from "./objects";
import { tablesCheck } from "./tables";
import type { Check } from "./types";
import { valuesCheck } from "./values";

const BY_ID: Record<CheckId, Check> = {
  header: headerCheck,
  tables: tablesCheck,
  columns: columnsCheck,
  keys: keysCheck,
  values: valuesCheck,
  objects: objectsCheck,
  names: namesCheck,
  incident: incidentCheck,
};

/** Every check in CHECK_IDS order; the record makes a missing check a type error. */
export const CHECKS: readonly Check[] = CHECK_IDS.map((id) => BY_ID[id]);
