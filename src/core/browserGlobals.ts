import { Buffer } from "buffer";
import process from "process/browser";

// Der Browser-Parser und seine Kryptografie-Abhängigkeiten erwarten diese Node-Globals.
Object.assign(globalThis, { Buffer, process });
