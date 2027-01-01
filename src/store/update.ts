import { createSlice } from "@reduxjs/toolkit";
import type { PayloadAction } from "@reduxjs/toolkit";

/** The desktop app's update offer; stays idle in the browser. */
export type UpdateState =
  | { status: "idle" }
  | { status: "available" | "installing" | "failed"; version: string };

const update = createSlice({
  name: "update",
  initialState: { status: "idle" } as UpdateState,
  reducers: {
    offered: (_state, { payload }: PayloadAction<string>): UpdateState => ({ status: "available", version: payload }),
    installing: (state): UpdateState => (state.status === "idle" ? state : { status: "installing", version: state.version }),
    installFailed: (state): UpdateState => (state.status === "idle" ? state : { status: "failed", version: state.version }),
    dismissed: (): UpdateState => ({ status: "idle" }),
  },
});

export const { offered, installing, installFailed, dismissed } = update.actions;
export const updateReducer = update.reducer;
