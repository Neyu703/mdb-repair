import { Buffer } from "buffer";
import process from "process/browser";

// The browser parser and its crypto dependencies expect these Node globals.
Object.assign(globalThis, { Buffer, process });
