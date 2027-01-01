import { configureStore, createSlice } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";
import type { Message } from "../core/message";
import type { CheckOptions, Diagnosis, Finding, PasswordState, Progress } from "../core/report";
import { optionsReducer, readOptions, writeOptions } from "./options";
import { updateReducer } from "./update";
import type { OptionsStorage } from "./options";

/** The chosen file as shown to the user; plain data so it can live in the store. */
export type FileInfo = { name: string; size: number; modified: number };

/** Every scan remembers the options it ran with, so the panel can offer a re-scan once they change. */
export type ScanState =
  | { status: "idle" }
  | { status: "reading"; file: FileInfo; options: CheckOptions; progress?: Progress }
  | { status: "ready"; file: FileInfo; options: CheckOptions; report: Diagnosis }
  | { status: "failed"; file: FileInfo; options: CheckOptions; error: Message; findings: Finding[]; password?: PasswordState };

type Scanned = { file: FileInfo; options: CheckOptions };

const scan = createSlice({
  name: "scan",
  initialState: { status: "idle" } as ScanState,
  reducers: {
    started: (_state, { payload }: PayloadAction<Scanned>): ScanState => ({ status: "reading", ...payload }),
    succeeded: (_state, { payload }: PayloadAction<Scanned & { report: Diagnosis }>): ScanState => ({
      status: "ready",
      ...payload,
    }),
    progressed: (state, { payload }: PayloadAction<Progress>): ScanState =>
      state.status === "reading" ? { ...state, progress: payload } : state,
    failed: (
      _state,
      { payload }: PayloadAction<Scanned & { error: Message; findings: Finding[]; password?: PasswordState }>,
    ): ScanState => ({
      status: "failed",
      ...payload,
    }),
    cleared: (): ScanState => ({ status: "idle" }),
  },
});

export const { started, progressed, succeeded, failed, cleared } = scan.actions;

/** With a storage the options are loaded from it and written back on every change. */
export function createAppStore(storage?: OptionsStorage) {
  const store = configureStore({
    reducer: { scan: scan.reducer, options: optionsReducer, update: updateReducer },
    preloadedState: storage ? { options: readOptions(storage) } : undefined,
  });
  if (storage) {
    let saved = store.getState().options;
    store.subscribe(() => {
      const { options } = store.getState();
      if (options === saved) return;
      saved = options;
      writeOptions(storage, options);
    });
  }
  return store;
}

export type AppStore = ReturnType<typeof createAppStore>;
export type RootState = ReturnType<AppStore["getState"]>;
export type AppDispatch = AppStore["dispatch"];
export const selectScan = (state: RootState): ScanState => state.scan;
