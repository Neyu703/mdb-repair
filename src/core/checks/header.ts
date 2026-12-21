import type { FileFacts, Finding } from "../report";
import { FORMATS, readJetHeader } from "../jetHeader";
import type { Engine, Protection } from "../jetHeader";
import { formatNumber } from "../text";
import { finding } from "./types";
import type { Check } from "./types";

const GIB = 1024 ** 3;
/** Access refuses to grow a database beyond 2 GB; warn while there is still room to compact. */
export const SIZE_LIMIT = 2 * GIB;
export const SIZE_WARNING = 1.8 * GIB;

const error = (title: string, detail: string): Finding => finding("header", "error", title, detail);
const warning = (title: string, detail: string): Finding => finding("header", "warning", title, detail);
const info = (title: string, detail: string): Finding => finding("header", "info", title, detail);

const gigabytes = (size: number): string => `${(size / GIB).toLocaleString("de-DE", { maximumFractionDigits: 2 })} GB`;

function sizeFindings(size: number, pageSize: number): Finding[] {
  if (size < pageSize) {
    return [error("Datei ist abgeschnitten", `Die Datei ist kleiner als eine einzige Seite (${formatNumber(pageSize)} Byte). Sie ist unvollständig kopiert oder gespeichert worden, das Original oder eine Sicherung suchen.`)];
  }
  const rest = size % pageSize;
  if (rest === 0) return [];
  return [
    error(
      "Datei ist abgeschnitten",
      `Die Dateigröße ist kein Vielfaches der Seitengröße (${formatNumber(pageSize)} Byte), die letzte Seite ist nur ${formatNumber(rest)} Byte lang. Typisch für eine abgebrochene Kopie oder einen vollen Datenträger. Wenn möglich das Original erneut kopieren.`,
    ),
  ];
}

function limitFindings(size: number): Finding[] {
  if (size > SIZE_LIMIT) {
    return [error("Datei über 2 GB", `Die Datei ist ${gigabytes(size)} groß, Access öffnet höchstens 2 GB. Das Reparaturskript scheitert daran ebenfalls; Daten nur mit anderen Werkzeugen in mehrere Dateien aufteilen.`)];
  }
  if (size >= SIZE_WARNING) {
    return [warning("Datei nahe an 2 GB", `Die Datei ist ${gigabytes(size)} groß, Access schafft höchstens 2 GB. Beim Komprimieren braucht Access kurz zusätzlichen Platz; wird die Grenze erreicht, bricht es ab. Alte Daten auslagern.`)];
  }
  return [];
}

function protectionFindings(engine: Engine, { passwordSet, encoded }: Protection): Finding[] {
  if (engine === "ace" && encoded) {
    return [
      warning(
        "Datenbank ist verschlüsselt",
        "Die Datei ist mit einem Datenbankkennwort verschlüsselt. Diese Prüfung im Browser kann sie nicht lesen. Das Reparaturskript fragt beim Start nach dem Kennwort oder nimmt es über /kennwort: entgegen (die Abfrage ist sicherer, denn /kennwort: steht in der Prozessliste im Klartext).",
      ),
    ];
  }
  const password: Finding[] = passwordSet
    ? [warning("Datenbankkennwort gesetzt", "Das Reparaturskript fragt beim Start nach dem Kennwort oder nimmt es über /kennwort: entgegen. Die Abfrage ist sicherer, denn /kennwort: steht in der Prozessliste im Klartext.")]
    : [];
  const coded: Finding[] = encoded
    ? [info("Datenbank ist kodiert", "Die Datei wurde mit „Datenbank kodieren“ verschlüsselt. Die Prüfung und Access lesen sie trotzdem.")]
    : [];
  return [...password, ...coded];
}

/** Works on the raw bytes only, so it also explains files mdb-reader cannot open. */
export function headerFindings(bytes: Uint8Array): Finding[] {
  const header = readJetHeader(bytes);
  if (header.kind === "empty") return [error("Datei ist leer", "Die Datei hat 0 Byte und enthält keine Daten. Eine Sicherungskopie suchen.")];
  if (header.kind === "foreign") {
    return [error("Keine Access-Datei", "Der Dateikopf ist nicht der einer Access-Datenbank (Jet oder ACE). Die Datei hat nur die Endung, ist überschrieben oder vollständig beschädigt.")];
  }
  if (header.pageSize === null) {
    const known = Object.values(FORMATS).join(", ");
    return [warning("Unbekannte Access-Version", `Die Versionskennung ${header.version} ist unbekannt (bekannt: ${known}). Die Datei stammt aus einer neueren Access-Version oder ihr Kopf ist beschädigt.`), ...limitFindings(bytes.length)];
  }
  const protection = header.protection ? protectionFindings(header.engine, header.protection) : [];
  return [...sizeFindings(bytes.length, header.pageSize), ...limitFindings(bytes.length), ...protection];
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
