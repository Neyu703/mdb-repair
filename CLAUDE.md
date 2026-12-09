# mdb-repair

Vite/React/Redux-App (`src/`), prüft Access-Dateien im Browser; der Build (`site/`) wird mitcommittet.

## Commits

Jeder Commit endet mit einem `Tags:`-Trailer (`Tags: <typ>, <bereich>, …`, siehe smart-commit). Erlaubte Bereiche, nach Gruppen:

- **App:** `diagnose` (core/diagnosis, Worker, useDiagnosis), `bericht` (Report, report.ts), `reparatur` (RepairPanel, MDB_reparieren.cmd), `oberflaeche` (App, Download, Styles)
- **Sonstiges:** `build` (site/, Pages-Workflow), `tests` (inkl. Fixtures), `docs`

Commit-Tags: diagnose, bericht, reparatur, oberflaeche, build, tests, docs

Typen (erster Wert) und Format: `~/.claude/skills/smart-commit/MESSAGE-FORMAT.md`.
