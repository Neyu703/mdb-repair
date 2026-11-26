# mdb-repair

Rettet Access-Datenbanken (`.mdb`, `.accdb`), die Access nicht mehr öffnet, etwa mit „`Id` ist in dieser Tabelle kein Index“ oder wenn „Komprimieren und reparieren“ scheitert. Eine einzige Datei, keine Installation, kein Python.

## Web-App

Die [Browserdiagnose](https://neyu703.github.io/mdb-repair/) liest jede Zeile jeder Tabelle und meldet, ob alles lesbar ist. Sie zählt außerdem, was die Reparatur nicht übernimmt: Abfragen, Formulare, Berichte, Makros, VBA-Module und Beziehungen, gelesen aus `MSysObjects` und `MSysRelationships`. Bei `STOERUNG` prüft sie, ob die Spalte `ID` für den Index `Id` vorhanden ist. Indizes selbst kann sie nicht prüfen. Die Datei wird weder hochgeladen noch verändert, gelesen wird in einem Web Worker. Auf derselben Seite kann man das Windows-Reparaturskript herunterladen.

Für die Entwicklung im Projektordner `pnpm install --frozen-lockfile` und `pnpm dev` ausführen. `pnpm test` prüft Diagnose, Zustand und Oberfläche, unter anderem gegen die synthetische Testdatenbank `src/core/__fixtures__/sample.mdb` (neu bauen mit `scripts/make-fixture.ps1`, braucht Access unter Windows). `pnpm build` legt die statische Seite mitsamt Skript unter `site/` ab, siehe [Deployment](#deployment). Styling kommt aus der privaten Bibliothek `react-lib`. `pnpm install` braucht deshalb Lesezugriff auf sie, ohne den lassen sich nur das Skript und die fertige Seite in `site/` nutzen.

## Benutzung

1. `MDB_reparieren.cmd` neben die kaputte Datenbank legen.
2. Doppelklicken, Nummer der Datei eingeben. Liegt nur eine Datenbank im Ordner, reicht Enter. Man kann die Datenbank auch auf die `.cmd` ziehen oder während der Abfrage ins Fenster ziehen.
3. Neben dem Original entstehen `<Name>_repariert.mdb` und `<Name>_repariert.log`. Gibt es die schon, wird hochgezählt: `_repariert_2`, `_3` …
4. Die neue Datei in Access öffnen und einmal „Datenbanktools → Datenbank komprimieren und reparieren“ ausführen, danach ist sie wieder kleiner.

Das Original wird nie verändert. Schlägt etwas fehl, entsteht keine `_repariert`-Datei, nur `<Name>_reparatur_fehler.log` neben dem Original.

## Was passiert

1. Kopie der Datenbank in `%TEMP%` anlegen und per SHA-256 prüfen, dass sie dem Original gleicht.
2. Tabellen, Zeilenzahlen, Indizes und Abfragen auslesen.
3. **Hauptweg:** Die Kopie mit der Access-Engine (DAO) komprimieren, das ist dasselbe wie „Komprimieren und reparieren“ in Access. Dabei bleibt alles erhalten: Tabellen, Indizes, Feldeigenschaften, Abfragen, Beziehungen, Formulare, Berichte, Makros und VBA.
4. **Notfallweg**, nur wenn Schritt 3 scheitert: neue Datei anlegen, Tabellen mit denselben Spalten und Typen erstellen, alle Zeilen kopieren (AutoWert-Spalten behalten ihre Werte), Indizes übernehmen, dann per DAO Feldeigenschaften, Beziehungen und Abfragen übertragen.
5. Bei `STOERUNG` den Index `Id` auf `ID` anlegen, falls er fehlt. Das Störungsprogramm erwartet ihn, sonst meldet Access „Id ist in dieser Tabelle kein Index“.
6. Prüfen: Spalten, Zeilenzahl und eine Prüfsumme jeder Zeile über alle Spalten müssen gleich sein, die Reihenfolge der Zeilen ist egal.
7. Erst dann die Datei neben das Original legen.

Jeder Schritt steht mit Uhrzeit, Details und Dauer im Fenster und im Protokoll.

## Was verloren gehen kann

Auf dem Hauptweg nichts. Nur auf dem Notfallweg fehlen Formulare, Berichte, Makros und VBA, weil Access sie in einem eigenen Speicher ablegt, den nur das Komprimieren mitnimmt. Das Skript nennt sie dann einzeln, die Web-Seite warnt schon vorher.

Schreibt ein Programm weiter ins Original, fehlen in der Kopie alle späteren Einträge.

## Voraussetzungen

- Windows 10 oder 11. PowerShell 5.1 ist dort immer dabei.
- Für `.mdb` reicht Windows selbst. Ohne Access nimmt das Skript Jet und DAO 3.6 von Windows und startet sich dafür selbst in 32 Bit neu.
- Für `.accdb` braucht es Access oder die kostenlose „Microsoft Access Database Engine“.
- Im Ordner der Datenbank muss man schreiben dürfen. Das prüft das Skript am Anfang.

Ist das Kompilieren gesperrt, wie auf manchen Firmen-PCs, kopiert es ohne kompilierten Teil weiter. Das ist etwas langsamer, das Protokoll zeigt den Modus an.

## Bekannte Stolperstellen

- Kommt die `.cmd` per Mail oder Download, warnt Windows beim ersten Start („Der Computer wurde durch Windows geschützt“). Dann „Weitere Informationen → Trotzdem ausführen“ klicken, oder vorher in den Datei-Eigenschaften „Zulassen“ anhaken.
- Startet man das Skript über einen Netzwerkpfad (`\\server\…`), meldet `cmd` dass UNC-Pfade nicht unterstützt werden. Das ist harmlos, das Skript läuft trotzdem.

## Aufbau

`public/MDB_reparieren.cmd` ist ein Batch-PowerShell-Hybrid: Der Batch-Kopf (`<# : … #>`, für PowerShell ein Kommentar) startet PowerShell, die den Rest derselben Datei ausführt. Die Schleifen zum Kopieren und Prüfen sind eingebettetes C# (`Add-Type`), dafür ist kein Compiler nötig, den bringt .NET Framework mit. Die Datei muss CRLF-Zeilenenden behalten, `.gitattributes` sorgt dafür.

Getestet mit einer Kopie einer `STOER2000.mdb` mit 26.884 Zeilen: Hauptweg mit DAO 16 (3 Sekunden) und mit DAO 3.6 in 32 Bit, Notfallweg mit absichtlich gesperrtem Komprimieren (rund 40 Sekunden), dazu die Testdatenbank mit Abfragen und Beziehung auf dem Notfallweg. Ältere Läufe: Netzwerkpfad und ohne Compiler.

## Deployment

`react-lib` ist ein privates Repo, GitHub Actions kann es daher nicht installieren. Deshalb wird die Seite lokal gebaut und der Ordner `site/` committet. `.github/workflows/pages.yml` lädt nur diesen Ordner zu GitHub Pages hoch. Vor jedem Commit, der die App ändert: `pnpm test` und `pnpm build`, dann `site/` mitcommitten.
