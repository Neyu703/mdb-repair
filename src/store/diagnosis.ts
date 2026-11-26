import { configureStore, createSlice } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import type { Diagnosis } from "../core/report";

/** The chosen file as shown to the user; plain data so it can live in the store. */
export type FileInfo = { name: string; size: number; modified: number };

export type ScanState =
  | { status: "idle" }
  | { status: "reading"; file: FileInfo }
  | { status: "ready"; file: FileInfo; report: Diagnosis }
  | { status: "failed"; file: FileInfo; error: string };

const scan = createSlice({
  name: "scan",
  initialState: { status: "idle" } as ScanState,
  reducers: {
    started: (_state, { payload: file }: PayloadAction<FileInfo>): ScanState => ({ status: "reading", file }),
    succeeded: (_state, { payload }: PayloadAction<{ file: FileInfo; report: Diagnosis }>): ScanState => ({
      status: "ready",
      ...payload,
    }),
    failed: (_state, { payload }: PayloadAction<{ file: FileInfo; error: string }>): ScanState => ({
      status: "failed",
      ...payload,
    }),
    cleared: (): ScanState => ({ status: "idle" }),
  },
});

export const { started, succeeded, failed, cleared } = scan.actions;
export const createAppStore = () => configureStore({ reducer: { scan: scan.reducer } });
export type AppStore = ReturnType<typeof createAppStore>;
export type RootState = ReturnType<AppStore["getState"]>;
export type AppDispatch = AppStore["dispatch"];
export const selectScan = (state: RootState): ScanState => state.scan;
