import type { FileFacts, Finding } from "../report";
import { FORMATS, readJetHeader } from "../jetHeader";
import type { Engine, Protection } from "../jetHeader";
import type { MessageValue } from "../message";
import { finding } from "./types";
import type { Check, FindingKey } from "./types";

const GIB = 1024 ** 3;
/** Access refuses to grow a database beyond 2 GB; warn while there is still room to compact. */
export const SIZE_LIMIT = 2 * GIB;
export const SIZE_WARNING = 1.8 * GIB;

type Values = Record<string, MessageValue>;

const error = (key: FindingKey, values?: Values): Finding => finding("header", "error", key, { values });
const warning = (key: FindingKey, values?: Values): Finding => finding("header", "warning", key, { values });
const info = (key: FindingKey): Finding => finding("header", "info", key);

function sizeFindings(size: number, pageSize: number): Finding[] {
  if (size < pageSize) return [error("header.smallerThanPage", { pageSize })];
  const rest = size % pageSize;
  if (rest === 0) return [];
  return [error("header.truncated", { pageSize, rest })];
}

function limitFindings(size: number): Finding[] {
  const gigabytes = size / GIB;
  if (size > SIZE_LIMIT) return [error("header.overLimit", { gigabytes })];
  if (size >= SIZE_WARNING) return [warning("header.nearLimit", { gigabytes })];
  return [];
}

function protectionFindings(engine: Engine, { passwordSet, encoded }: Protection): Finding[] {
  if (engine === "ace" && encoded) return [warning("header.encrypted")];
  const password: Finding[] = passwordSet ? [warning("header.passwordSet")] : [];
  const coded: Finding[] = encoded ? [info("header.encoded")] : [];
  return [...password, ...coded];
}

/** Works on the raw bytes only, so it also explains files mdb-reader cannot open. */
export function headerFindings(bytes: Uint8Array): Finding[] {
  const header = readJetHeader(bytes);
  if (header.kind === "empty") return [error("header.empty")];
  if (header.kind === "foreign") return [error("header.foreign")];
  if (header.pageSize === null) {
    const known = Object.values(FORMATS).join(", ");
    return [warning("header.unknownVersion", { version: header.version, known }), ...limitFindings(bytes.length)];
  }
  const protection = header.protection ? protectionFindings(header.engine, header.protection) : [];
  return [...sizeFindings(bytes.length, header.pageSize), ...limitFindings(bytes.length), ...protection];
}

/** Only an encrypted ACE file needs the password to be read; Jet passwords are no encryption. */
export function isEncrypted(bytes: Uint8Array): boolean {
  const header = readJetHeader(bytes);
  return header.kind === "access" && header.engine === "ace" && header.protection?.encoded === true;
}

export function fileFacts(bytes: Uint8Array): FileFacts {
  const header = readJetHeader(bytes);
  const size = bytes.length;
  if (header.kind !== "access") return { format: null, pageSize: null, size, creationDate: null, hasPassword: false };
  const { protection } = header;
  return {
    format: header.format,
    pageSize: header.pageSize,
    size,
    creationDate: protection?.creationDate?.toISOString() ?? null,
    // ACE has no separate password: setting one always encrypts the file
    hasPassword: protection !== null && (protection.passwordSet || (header.engine === "ace" && protection.encoded)),
  };
}

export const headerCheck: Check = {
  id: "header",
  run: ({ bytes }) => ({ findings: headerFindings(bytes) }),
};
