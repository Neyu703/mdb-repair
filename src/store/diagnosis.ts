import { configureStore, createSlice } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import type { Diagnosis } from "../core/diagnosis";

type ScanState =
  | { status: "idle" }
  | { status: "reading"; name: string }
  | { status: "ready"; name: string; report: Diagnosis }
  | { status: "failed"; name: string; error: string };

const scan = createSlice({
  name: "scan",
  initialState: { status: "idle" } as ScanState,
  reducers: {
    started: (_state, { payload: name }: PayloadAction<string>): ScanState => ({
      status: "reading", name,
    }),
    succeeded: (_state, { payload }: PayloadAction<{ name: string; report: Diagnosis }>): ScanState => ({
      status: "ready", ...payload,
    }),
    failed: (_state, { payload }: PayloadAction<{ name: string; error: string }>): ScanState => ({
      status: "failed", ...payload,
    }),
    cleared: (): ScanState => ({ status: "idle" }),
  },
});

export const { started, succeeded, failed, cleared } = scan.actions;
export const createAppStore = () => configureStore({ reducer: scan.reducer });
export type AppStore = ReturnType<typeof createAppStore>;
export type RootState = ReturnType<AppStore["getState"]>;
