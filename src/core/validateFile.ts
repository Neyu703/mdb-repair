export function validateFile(file: Pick<File, "name" | "size">): string | null {
  if (!/\.(mdb|accdb)$/i.test(file.name)) {
    return "Wähle eine Access-Datei mit der Endung .mdb oder .accdb.";
  }
  if (file.size === 0) {
    return "Die Datei ist leer. Wähle eine andere Datei oder eine Sicherungskopie.";
  }
  return null;
}
