// Builds synthetic Access headers: page 0 written in plain form, then scrambled like Access does.
import { CREATION_DATE_OFFSET, PASSWORD_OFFSET, SCRAMBLE_KEY, SCRAMBLE_START, VERSION_OFFSET, rc4 } from "../jetHeader";

export type HeaderSpec = {
  signature?: string;
  version?: number;
  size?: number;
  password?: string;
  encodingKey?: number[];
  /** Days since 30.12.1899, Access' date format. */
  creationDays?: number;
};

export function makeHeader({ signature = "Standard Jet DB", version = 1, size = 4096 * 4, password = "", encodingKey = [0, 0, 0, 0], creationDays = 46000.5 }: HeaderSpec = {}): Uint8Array {
  const bytes = new Uint8Array(size);
  const jet3 = version === 0;
  const scrambled = jet3 ? 126 : 128;
  const page = new Uint8Array(SCRAMBLE_START + scrambled);
  const view = new DataView(page.buffer);
  page.set([...signature].map((char) => char.charCodeAt(0)), 4);
  page[VERSION_OFFSET] = version;
  page.set(encodingKey, 0x3e);
  const passwordSize = jet3 ? 20 : 40;
  const plain = new Uint8Array(passwordSize);
  [...password].forEach((char, index) => {
    const code = char.charCodeAt(0);
    if (jet3) {
      plain[index] = code;
    } else {
      plain[index * 2] = code & 0xff;
      plain[index * 2 + 1] = code >> 8;
    }
  });
  if (!jet3) {
    view.setFloat64(CREATION_DATE_OFFSET, creationDays, true);
    const seed = new DataView(new ArrayBuffer(4));
    seed.setInt32(0, Math.floor(creationDays), true);
    plain.forEach((byte, index) => (plain[index] = byte ^ seed.getUint8(index % 4)));
  }
  page.set(plain, PASSWORD_OFFSET);
  page.set(rc4(SCRAMBLE_KEY, page.subarray(SCRAMBLE_START)), SCRAMBLE_START);
  bytes.set(page.subarray(0, Math.min(page.length, size)));
  return bytes;
}

/** Writes a Jet 4 password into a copy of a real file, the way Access stores it. */
export function withPassword(bytes: Uint8Array, password: string): Uint8Array {
  const copy = Uint8Array.from(bytes);
  const page = rc4(SCRAMBLE_KEY, copy.subarray(SCRAMBLE_START, SCRAMBLE_START + 128));
  const view = new DataView(page.buffer);
  const seed = new DataView(new ArrayBuffer(4));
  seed.setInt32(0, Math.floor(view.getFloat64(CREATION_DATE_OFFSET - SCRAMBLE_START, true)), true);
  for (let index = 0; index < 40; index++) {
    const code = index / 2 < password.length ? password.charCodeAt(Math.floor(index / 2)) : 0;
    const byte = index % 2 === 0 ? code & 0xff : code >> 8;
    page[PASSWORD_OFFSET - SCRAMBLE_START + index] = byte ^ seed.getUint8(index % 4);
  }
  copy.set(rc4(SCRAMBLE_KEY, page), SCRAMBLE_START);
  return copy;
}
