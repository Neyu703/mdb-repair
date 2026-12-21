// Maps mdb-reader's English error messages to explanations the UI can translate.
import { message } from "./message";
import type { Message, MessageKey } from "./message";

export type ExplainedError = {
  key: MessageKey;
  /** False when the message says the reader cannot handle the file, not that the file is broken. */
  damage: boolean;
};

const KNOWN: readonly (readonly [RegExp, MessageKey, boolean])[] = [
  [/does not belong to table/, "readError.foreignPage", true],
  [/Wrong page type/, "readError.pageType", true],
  [/Page \d+ does not exist/, "readError.pageMissing", true],
  [/out of range|outside buffer|out of bounds|beyond buffer/i, "readError.outOfRange", true],
  [/Unknown (memo|OLE) type/, "readError.memoOle", true],
  [/Cannot read rows > 1000/, "readError.tooManyRows", true],
  [/Could not find table definition page/, "readError.definitionPage", true],
  [/Unsupported column type|Complex columns are not supported/, "readError.columnType", false],
  [/Wrong password/, "readError.password", false],
  [/Unsupported version/, "readError.version", false],
  [/not implemented|not supported|encryption/i, "readError.encryption", false],
];

export function explainError(rawMessage: string): ExplainedError {
  const match = KNOWN.find(([pattern]) => pattern.test(rawMessage));
  return match ? { key: match[1], damage: match[2] } : { key: "readError.unknown", damage: true };
}

/** Explanation plus the original message, for finding details. */
export function describeError(rawMessage: string): Message {
  return message("readError.described", { text: message(explainError(rawMessage).key), raw: rawMessage });
}
