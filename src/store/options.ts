import { createSlice } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import { CHECK_IDS, CHECK_INFO, DEFAULT_OPTIONS } from "../core/report";
import type { CheckId, CheckOptions } from "../core/report";

/** Row limits offered in the options panel; 0 reads every row. */
export const ROW_LIMITS = [0, 1_000, 10_000, 100_000] as const;

export type Preset = "quick" | "thorough";

export const OPTIONS_KEY = "mdb-repair.options";

/** The part of localStorage the store needs, so tests can pass a plain object. */
export type OptionsStorage = Pick<Storage, "getItem" | "setItem">;

function enabledFor(preset: Preset): Record<CheckId, boolean> {
  return Object.fromEntries(CHECK_IDS.map((id) => [id, preset === "thorough" || !CHECK_INFO[id].deep])) as Record<CheckId, boolean>;
}

/** The preset the switches currently match, null for a custom mix. */
export function presetOf({ enabled }: CheckOptions): Preset | null {
  return (["quick", "thorough"] as const).find((preset) => {
    const wanted = enabledFor(preset);
    return CHECK_IDS.every((id) => enabled[id] === wanted[id]);
  }) ?? null;
}

export function sameOptions(a: CheckOptions, b: CheckOptions): boolean {
  return a.rowLimit === b.rowLimit && CHECK_IDS.every((id) => a.enabled[id] === b.enabled[id]);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Reads stored options; anything missing, unknown or malformed falls back to the defaults. */
export function parseOptions(raw: string | null): CheckOptions {
  let stored: unknown = null;
  try {
    stored = raw === null ? null : JSON.parse(raw);
  } catch {
    // corrupt entry: start from the defaults
  }
  const source = isRecord(stored) ? stored : {};
  const enabled = isRecord(source.enabled) ? source.enabled : {};
  const rowLimit = ROW_LIMITS.find((limit) => limit === source.rowLimit) ?? DEFAULT_OPTIONS.rowLimit;
  return {
    enabled: Object.fromEntries(
      CHECK_IDS.map((id) => [id, typeof enabled[id] === "boolean" ? enabled[id] : DEFAULT_OPTIONS.enabled[id]]),
    ) as Record<CheckId, boolean>,
    rowLimit,
  };
}

// Storage can throw (private mode, quota, blocked cookies); options then just are not remembered
export function readOptions(storage: OptionsStorage): CheckOptions {
  try {
    return parseOptions(storage.getItem(OPTIONS_KEY));
  } catch {
    return DEFAULT_OPTIONS;
  }
}

export function writeOptions(storage: OptionsStorage, options: CheckOptions): void {
  try {
    storage.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // see readOptions
  }
}

const options = createSlice({
  name: "options",
  initialState: DEFAULT_OPTIONS,
  reducers: {
    checkToggled: (state, { payload }: PayloadAction<{ check: CheckId; enabled: boolean }>) => {
      state.enabled[payload.check] = payload.enabled;
    },
    presetApplied: (state, { payload: preset }: PayloadAction<Preset>) => {
      state.enabled = enabledFor(preset);
    },
    rowLimitChanged: (state, { payload: rowLimit }: PayloadAction<number>) => {
      state.rowLimit = rowLimit;
    },
  },
});

export const { checkToggled, presetApplied, rowLimitChanged } = options.actions;
export const optionsReducer = options.reducer;
export const selectOptions = (state: { options: CheckOptions }): CheckOptions => state.options;
