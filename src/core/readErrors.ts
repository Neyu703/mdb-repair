// Turns mdb-reader's English error messages into German explanations.

export type ExplainedError = {
  text: string;
  /** False when the message says the reader cannot handle the file, not that the file is broken. */
  damage: boolean;
};

const KNOWN: readonly (readonly [RegExp, string, boolean])[] = [
  [/does not belong to table/, "Eine Datenseite gehört laut ihrem Kopf zu einer anderen Tabelle, die Seitenkette der Tabelle ist beschädigt.", true],
  [/Wrong page type/, "Eine Seite hat nicht den erwarteten Seitentyp. Sie wurde überschrieben oder geleert, oder der Verweis auf sie ist kaputt.", true],
  [/Page \d+ does not exist/, "Ein Verweis zeigt auf eine Seite hinter dem Dateiende. Die Datei ist vermutlich abgeschnitten.", true],
  [/out of range|outside buffer|out of bounds|beyond buffer/i, "Ein Verweis zeigt außerhalb der Seite oder der Datei, die Daten an dieser Stelle sind beschädigt.", true],
  [/Unknown (memo|OLE) type/, "Ein Memo- oder OLE-Wert hat einen ungültigen Kopf und ist beschädigt.", true],
  [/Cannot read rows > 1000/, "Eine Datenseite gibt mehr Zeilen an, als auf eine Seite passen. Die Seite ist beschädigt.", true],
  [/Could not find table definition page/, "Die Definition der Tabelle ist nicht auffindbar, der Verweis im Objektverzeichnis ist kaputt.", true],
  [/Unsupported column type|Complex columns are not supported/, "Die Tabelle hat einen Spaltentyp, den die Browserprüfung nicht kennt. Das heißt nicht, dass sie beschädigt ist, prüfen lässt sie sich hier aber nicht.", false],
  [/Wrong password/, "Die Datei ist mit einem Kennwort verschlüsselt.", false],
  [/Unsupported version/, "Die Dateiversion ist unbekannt.", false],
  [/not implemented|not supported|encryption/i, "Diese Verschlüsselungsart kann die Browserprüfung nicht lesen.", false],
];

export function explainError(message: string): ExplainedError {
  const match = KNOWN.find(([pattern]) => pattern.test(message));
  return match ? { text: match[1], damage: match[2] } : { text: "Unbekannter Lesefehler.", damage: true };
}

/** Explanation plus the original message, for finding details. */
export function describeError(message: string): string {
  return `${explainError(message).text} (Meldung: ${message})`;
}
