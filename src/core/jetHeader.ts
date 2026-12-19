// Reads the database definition page (page 0) straight from the bytes, without mdb-reader, so even files
// that mdb-reader refuses get their facts. Offsets follow mdb-reader's JetFormat tables and mdbtools' HACKING.

export type Engine = "jet" | "ace";

/** Fields from the RC4-scrambled part of page 0; null when that part is missing or the version is unknown. */
export type Protection = {
  creationDate: Date | null;
  /** Database password field is not empty. */
  passwordSet: boolean;
  /** Page encoding key is set: Jet "encoded" database or ACE encryption. */
  encoded: boolean;
};

export type JetHeader =
  | { kind: "empty" }
  | { kind: "foreign" }
  | {
      kind: "access";
      engine: Engine;
      version: number;
      /** null for a version mdb-reader does not know */
      format: string | null;
      pageSize: number | null;
      protection: Protection | null;
    };

const SIGNATURE_OFFSET = 4;
const SIGNATURES: Record<string, Engine> = { "Standard Jet DB": "jet", "Standard ACE DB": "ace" };
const SIGNATURE_LENGTH = 15;
export const VERSION_OFFSET = 0x14;

/** Version byte at 0x14, as in mdb-reader's getJetFormat. */
export const FORMATS: Record<number, string> = {
  0: "Jet 3 (Access 97)",
  1: "Jet 4 (Access 2000–2003)",
  2: "ACE 12 (Access 2007)",
  3: "ACE 14 (Access 2010)",
  4: "ACE 15 (Access 2013)",
  5: "ACE 16 (Access 2016)",
  6: "ACE 17 (Access 2019)",
};

export const SCRAMBLE_START = 0x18;
export const SCRAMBLE_KEY = [0xc7, 0xda, 0x39, 0x6b] as const;
const ENCODING_KEY_OFFSET = 0x3e;
export const PASSWORD_OFFSET = 0x42;
export const CREATION_DATE_OFFSET = 0x72;
const DAYS_TO_UNIX_EPOCH = 25569;

/** Plain RC4; mdb-reader does the same, browsers dropped it from WebCrypto. Symmetric: also scrambles. */
export function rc4(key: readonly number[], data: Uint8Array): Uint8Array {
  const state = Uint8Array.from({ length: 256 }, (_, index) => index);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) % 256;
    [state[i], state[j]] = [state[j], state[i]];
  }
  const result = Uint8Array.from(data);
  let i = 0;
  j = 0;
  for (let k = 0; k < result.length; k++) {
    i = (i + 1) % 256;
    j = (j + state[i]) % 256;
    [state[i], state[j]] = [state[j], state[i]];
    result[k] ^= state[(state[i] + state[j]) % 256];
  }
  return result;
}

export function pageSizeOf(version: number): number {
  return version === 0 ? 2048 : 4096;
}

/** Jet 3 scrambles 126 bytes and keeps a 20-byte password, later versions 128 and 40. */
function layout(version: number): { scrambled: number; passwordSize: number } {
  return version === 0 ? { scrambled: 126, passwordSize: 20 } : { scrambled: 128, passwordSize: 40 };
}

function engineOf(bytes: Uint8Array): Engine | null {
  if (bytes.length <= VERSION_OFFSET || bytes[0] !== 0) return null;
  const signature = String.fromCharCode(...bytes.subarray(SIGNATURE_OFFSET, SIGNATURE_OFFSET + SIGNATURE_LENGTH));
  return SIGNATURES[signature] ?? null;
}

const isEmpty = (bytes: Uint8Array): boolean => bytes.every((byte) => byte === 0);

function readCreationDate(view: DataView): Date | null {
  const date = new Date(Math.round((view.getFloat64(CREATION_DATE_OFFSET, true) - DAYS_TO_UNIX_EPOCH) * 86_400_000));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Jet 4 and later XOR the password with the integer part of the creation date, repeated. */
function passwordMask(view: DataView, size: number): Uint8Array {
  const seed = new DataView(new ArrayBuffer(4));
  seed.setInt32(0, Math.floor(view.getFloat64(CREATION_DATE_OFFSET, true)), true);
  return Uint8Array.from({ length: size }, (_, index) => seed.getUint8(index % 4));
}

export function readProtection(bytes: Uint8Array, version: number): Protection {
  const { scrambled, passwordSize } = layout(version);
  const page = Uint8Array.from(bytes.subarray(0, SCRAMBLE_START + scrambled));
  page.set(rc4(SCRAMBLE_KEY, page.subarray(SCRAMBLE_START)), SCRAMBLE_START);
  const view = new DataView(page.buffer);
  const password = page.slice(PASSWORD_OFFSET, PASSWORD_OFFSET + passwordSize);
  const mask = version === 0 ? new Uint8Array(passwordSize) : passwordMask(view, passwordSize);
  return {
    creationDate: version === 0 ? null : readCreationDate(view),
    passwordSet: !isEmpty(password.map((byte, index) => byte ^ mask[index])),
    encoded: !isEmpty(page.subarray(ENCODING_KEY_OFFSET, ENCODING_KEY_OFFSET + 4)),
  };
}

export function readJetHeader(bytes: Uint8Array): JetHeader {
  if (bytes.length === 0) return { kind: "empty" };
  const engine = engineOf(bytes);
  if (!engine) return { kind: "foreign" };
  const version = bytes[VERSION_OFFSET];
  const format = FORMATS[version] ?? null;
  const pageSize = format === null ? null : pageSizeOf(version);
  const complete = pageSize !== null && bytes.length >= pageSize;
  return { kind: "access", engine, version, format, pageSize, protection: complete ? readProtection(bytes, version) : null };
}
