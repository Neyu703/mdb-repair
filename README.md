# mdb-repair

Rettet Access-Datenbanken (`.mdb`, `.accdb`), die Access nicht mehr öffnet, etwa mit „`Id` ist in dieser Tabelle kein Index“ oder wenn „Komprimieren und reparieren“ scheitert. Eine einzige Datei, keine Installation, kein Python.

## Web-App

Die [Browserdiagnose](https://neyu703.github.io/mdb-repair/) prüft die Datei in acht Modulen, jedes einzeln abschaltbar unter „Prüfoptionen“ (Voreinstellungen „Schnell“ und „Gründlich“, Zeilenlimit je Tabelle, gespeichert im Browser):

- **Dateikopf** (auch bei unlesbaren Dateien): Jet 3 bis ACE 16, abgeschnittene Datei, 2-GB-Grenze, Kennwort oder Verschlüsselung, keine Access-Datei.
- **Tabellen:** jede Zeile lesen, mit dem Tabellenkopf vergleichen, Lesefehler auf Deutsch erklärt.
- **Spalten** (gründlich): bei Lesefehlern die kaputte Spalte eingrenzen, unbekannte Typen.
- **Schlüssel** (gründlich): doppelte oder leere Werte in AutoWert- und ID-Spalten, typischer Grund für kaputte Indizes.
- **Werte** (gründlich): unmögliche Datumswerte, Zeichensalat in Text.
- **Objekte:** Abfragen, Formulare, Berichte, Makros, VBA und Beziehungen aus `MSysObjects`/`MSysRelationships`, verknüpfte Tabellen, `~TMP`-Reste.
- **Namen:** reservierte Wörter, Sonderzeichen, doppelte Tabellen- und Spaltennamen.
- **Störungsprogramm:** ob `STOERUNG` die Spalte `ID` für den Index `Id` hat. Indizes selbst kann der Browser nicht lesen.

Befunde lassen sich nach Fehler, Warnung und Hinweis filtern, Tabellen durchsuchen, der Bericht als Text oder JSON herunterladen oder kopieren. Die Datei wird weder hochgeladen noch verändert, gelesen wird in einem Web Worker, Tabelle für Tabelle. Jedes Modul liegt in `src/core/checks/`, neue Prüfungen kommen dort plus in `CHECK_IDS`/`CHECK_INFO` (`src/core/report.ts`) dazu.

Für die Entwicklung im Projektordner `pnpm install --frozen-lockfile` und `pnpm dev` ausführen. `pnpm test` prüft Diagnose, Zustand und Oberfläche, unter anderem gegen die synthetische Testdatenbank `src/core/__fixtures__/sample.mdb` (neu bauen mit `scripts/make-fixture.ps1`, braucht Access unter Windows). `pnpm build` legt die statische Seite mitsamt Skript unter `site/` ab, siehe [Deployment](#deployment). Styling kommt aus der privaten Bibliothek `react-lib`. `pnpm install` braucht deshalb Lesezugriff auf sie, ohne den lassen sich nur das Skript und die fertige Seite in `site/` nutzen.

## Benutzung

1. `MDB_reparieren.cmd` neben die kaputte Datenbank legen.
2. Doppelklicken und im Startmenü wählen (Enter = 1): `[1]` Reparieren, `[2]` Nur prüfen, `[3]` Alle Datenbanken im Ordner reparieren, `[O]` weitere Optionen (Zielordner, Notfallweg erzwingen, Index-Korrektur aus). Bei 1 die Nummer der Datei eingeben. Liegt nur eine Datenbank im Ordner, reicht Enter. Man kann auch eine oder mehrere Datenbanken auf die `.cmd` ziehen (dann gibt es nur 1 und 2) oder während der Abfrage eine Datei ins Fenster ziehen. Bei mehreren Dateien läuft jede für sich mit eigenem Protokoll, am Ende steht eine Übersicht.
3. Neben dem Original entstehen `<Name>_repariert.mdb` und `<Name>_repariert.log`. Gibt es die schon, wird hochgezählt: `_repariert_2`, `_3` …
4. Die neue Datei in Access öffnen und einmal „Datenbanktools → Datenbank komprimieren und reparieren“ ausführen, danach ist sie wieder kleiner.

Das Original wird nie verändert. Schlägt etwas fehl, entsteht keine `_repariert`-Datei, nur `<Name>_reparatur_fehler.log` neben dem Original (bzw. im Zielordner).

Für Verknüpfungen und Automatisierung gibt es Schalter, `MDB_reparieren.cmd /?` zeigt sie. Mit Schaltern entfällt das Startmenü.

| Schalter | Wirkung |
| --- | --- |
| `/pruefen` | Nur prüfen: alles lesen und im Temp-Ordner testweise komprimieren, es entsteht nur `<Name>_pruefung.log` |
| `/notfall` | Notfallweg erzwingen, Komprimieren überspringen |
| `/ohneindex` | Den Index `Id` für `STOERUNG` nicht anlegen |
| `/ziel:<Ordner>` | Ergebnis und Protokoll in diesen Ordner (wird angelegt, relativ zum Ordner der Datenbank) |
| `/kennwort:<Wort>` | Kennwort einer geschützten Datenbank für alle angegebenen Dateien, steht nie im Protokoll; die reparierte Datei bekommt dasselbe Kennwort. Das Wort steht im Klartext in der Prozessliste, deshalb besser weglassen: das Skript fragt dann verdeckt danach |
| `/ohnepause` | Keine Rückfragen, am Ende keine Pause |

Beispiel: `MDB_reparieren.cmd "D:\Daten\STOER2000.mdb" "D:\Daten\ANDERE.mdb" /ziel:D:\Repariert /ohnepause`. Werte mit Leer- oder Sonderzeichen in Anführungszeichen setzen. Rückgabewert: 0 = alles fertig, 1 = eine Datei scheiterte, wurde abgebrochen oder nicht gefunden, 2 = `/pruefen` hat Fehler gefunden.

**Rückfragen bei Risiken** (nur mit Terminal): Sperrdatei vorhanden (`[W]arten` bis sie weg ist, `[T]rotzdem` als Schnappschuss oder `[A]bbrechen`) und ein Notfallweg, bei dem etwas verloren ginge (`J` = trotzdem, Enter = abbrechen, die Datei zählt dann als „abgebrochen“). Mit `/notfall` ist der Verlust ausdrücklich gewünscht, mit `/ohnepause` ohne `/notfall` gilt „nein“, damit nichts unbemerkt verloren geht.

**Kennwort:** Ist die Datenbank kennwortgeschützt und ohne `/kennwort:` gestartet, fragt das Skript bis zu dreimal danach (verdeckte Eingabe). Das Kennwort steht nie im Protokoll. Die reparierte Datei bekommt es zurück; klappt das nicht, meldet das Skript, dass es in Access neu gesetzt werden muss.

## Was passiert

1. Vorprüfung, bevor etwas kopiert wird: Sperrdatei (`.ldb`/`.laccdb`, dazu ob die Datei wirklich geöffnet ist), Lesbarkeit und Schreibschutz, Dateikopf (`Standard Jet DB`/`Standard ACE DB`, Version von Jet 3 bis ACE 16, passt die Endung), abgeschnittene Datei (Länge kein Vielfaches der Seitengröße), Größe (ab 1,8 GB Warnung, über 2 GB Abbruch), Schreibrecht im Zielordner und freier Platz (`%TEMP%` dreimal die Dateigröße, Zielordner anderthalbmal; Netzwerkpfade werden nicht geprüft).
2. Kopie der Datenbank in `%TEMP%` anlegen und per SHA-256 prüfen, dass sie dem Original gleicht.
3. Tabellen, Indizes und Abfragen auslesen und jede Zeile jeder Tabelle lesen. Gemeldet werden unlesbare Zeilen (wie viele vor dem Fehler lesbar waren), Zeilenzahl laut Tabelle ungleich lesbaren Zeilen, doppelte Werte in AutoWert-Spalten (zerstören typischerweise den Primärschlüssel), ein fehlender Index `Id` bei `STOERUNG` und eine `MSysCompactError`-Tabelle von einem früheren verlustreichen Komprimieren. Verknüpfte Tabellen werden gemeldet, aber nicht geprüft. Bei Kennwortfehlern fragt das Skript nach dem Kennwort oder nennt `/kennwort:…`.
4. **Hauptweg:** Die Kopie mit der Access-Engine (DAO) komprimieren, das ist dasselbe wie „Komprimieren und reparieren“ in Access. Dabei bleibt alles erhalten: Tabellen, Indizes, Feldeigenschaften, Abfragen, Beziehungen, Formulare, Berichte, Makros und VBA. Verwirft die Engine dabei beschädigte Datensätze (`MSysCompactError` hat neue Einträge), gilt der Hauptweg als gescheitert und es geht mit dem Notfallweg weiter, damit nichts still verloren geht.
5. **Notfallweg**, nur wenn Schritt 4 scheitert oder mit `/notfall`: neue Datei anlegen, Tabellen mit denselben Spalten und Typen erstellen, alle Zeilen kopieren (AutoWert-Spalten behalten ihre Werte), Indizes übernehmen, dann per DAO Feldeigenschaften, Beziehungen, Abfragen und verknüpfte Tabellen übertragen. Spalten mit einem Typ ohne Gegenstück (etwa Mehrwertfelder) lässt das Skript aus und meldet sie. Gibt es etwas, das dabei verloren ginge, fragt es vorher nach.
6. Bei `STOERUNG` den Index `Id` auf `ID` anlegen, falls er fehlt (nicht mit `/ohneindex`). Das Störungsprogramm erwartet ihn, sonst meldet Access „Id ist in dieser Tabelle kein Index“.
7. Hatte das Original ein Kennwort, bekommt die reparierte Datei dasselbe.
8. Prüfen: Spalten, Zeilenzahl und eine Prüfsumme jeder Zeile über alle Spalten müssen gleich sein, die Reihenfolge der Zeilen ist egal (ausgelassene Spalten zählen auf beiden Seiten nicht mit).
9. Erst dann die Datei neben das Original (oder in den Zielordner) legen.

Mit `/pruefen` laufen nur die Schritte 1 bis 3, dazu ein Probe-Komprimieren im Temp-Ordner samt Vergleich aus Schritt 8. So sieht man vorher, ob der Hauptweg klappt.

Jeder Schritt steht mit Uhrzeit, Details und Dauer im Fenster und im Protokoll. Am Ende fasst ein Block Modus, Ergebnis, Dauer und alle Warnungen (⚠) und Fehler (✕) zusammen.

## Was verloren gehen kann

Auf dem Hauptweg nichts. Nur auf dem Notfallweg fehlen Formulare, Berichte, Makros und VBA, weil Access sie in einem eigenen Speicher ablegt, den nur das Komprimieren mitnimmt. Ebenso fehlen ausgelassene Spalten, und ohne DAO auch die verknüpften Tabellen. Das Skript nennt alles einzeln, die Web-Seite warnt schon vorher.

Schreibt ein Programm weiter ins Original, fehlen in der Kopie alle späteren Einträge.

## Voraussetzungen

- Windows 10 oder 11. PowerShell 5.1 ist dort immer dabei.
- Für `.mdb` reicht Windows selbst. Ohne Access nimmt das Skript Jet und DAO 3.6 von Windows und startet sich dafür selbst in 32 Bit neu.
- Für `.accdb` braucht es Access oder die kostenlose „Microsoft Access Database Engine“.
- Im Ordner der Datenbank (oder im Ordner aus `/ziel:`) muss man schreiben dürfen. Das prüft das Skript am Anfang, ebenso den freien Platz.

Ist das Kompilieren gesperrt, wie auf manchen Firmen-PCs, kopiert es ohne kompilierten Teil weiter. Das ist etwas langsamer, das Protokoll zeigt den Modus an.

## Bekannte Stolperstellen

- Kommt die `.cmd` per Mail oder Download, warnt Windows beim ersten Start („Der Computer wurde durch Windows geschützt“). Dann „Weitere Informationen → Trotzdem ausführen“ klicken, oder vorher in den Datei-Eigenschaften „Zulassen“ anhaken.
- Startet man das Skript über einen Netzwerkpfad (`\\server\…`), meldet `cmd` dass UNC-Pfade nicht unterstützt werden. Das ist harmlos, das Skript läuft trotzdem. Den freien Platz auf Netzwerkpfaden prüft es dann nicht.
- Eine Sperrdatei (`.ldb`/`.laccdb`) bleibt nach einem Absturz oft liegen. Das Skript sagt, ob die Datei wirklich geöffnet ist, und fragt, ob es weitermachen soll. Ist sie geöffnet, ist die Kopie ein Schnappschuss.
- Sonderzeichen wie `%`, `^` oder `&` im Kennwort kann `cmd` verändern. Dann das Kennwort in Anführungszeichen setzen oder ohne `/kennwort` starten, das Skript fragt bei Kennwortfehlern selbst nach. Ein `;` im Kennwort versteht DAO nicht, dann scheitert das Komprimieren und der Notfallweg übernimmt. Datenbanken mit Benutzerebenen-Sicherheit (Arbeitsgruppendatei `.mdw`) werden nicht unterstützt.
- `scripts/test-script.ps1` prüft das Skript ohne Windows und Access (CRLF, Syntax, PowerShell-5.1-Verträglichkeit, Schalter und Dateikopf): `pwsh -NoProfile -File scripts/test-script.ps1`.

## Aufbau

`public/MDB_reparieren.cmd` ist ein Batch-PowerShell-Hybrid: Der Batch-Kopf (`<# : … #>`, für PowerShell ein Kommentar) startet PowerShell, die den Rest derselben Datei ausführt. Die Schleifen zum Kopieren und Prüfen sind eingebettetes C# (`Add-Type`), dafür ist kein Compiler nötig, den bringt .NET Framework mit. Die Datei muss CRLF-Zeilenenden behalten, `.gitattributes` sorgt dafür.

Getestet mit einer Kopie einer `STOER2000.mdb` mit 26.884 Zeilen: Hauptweg mit DAO 16 (3 Sekunden) und mit DAO 3.6 in 32 Bit, Notfallweg mit absichtlich gesperrtem Komprimieren (rund 40 Sekunden), dazu die Testdatenbank mit Abfragen und Beziehung auf dem Notfallweg. Ältere Läufe: Netzwerkpfad und ohne Compiler.

## Deployment

`react-lib` ist ein privates Repo, GitHub Actions kann es daher nicht installieren. Deshalb wird die Seite lokal gebaut und der Ordner `site/` committet. `.github/workflows/pages.yml` lädt nur diesen Ordner zu GitHub Pages hoch. Vor jedem Commit, der die App ändert: `pnpm test` und `pnpm build`, dann `site/` mitcommitten.
