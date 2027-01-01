# mdb-repair

Vite/React/Redux app (`src/`) that checks Access files in the browser; the build (`site/`) is committed too.

Code, comments and docs are English; all visible app text goes through react-i18next (`src/i18n/`, English source `en.json`, German `de.json`). The check engine (`rust/`, compiled to WebAssembly; types and report logic in `src/core`) returns message keys, never display text.

## Commits

Every commit ends with a `Tags:` trailer (`Tags: <type>, <area>, …`, see smart-commit). Allowed areas, by group:

- **App:** `diagnosis` (rust/, worker, useDiagnosis), `report` (Report, report.ts), `repair` (RepairPanel, MDB_repair.cmd, rust/cli), `ui` (App, download, styles, i18n)
- **Other:** `build` (site/, Pages workflow), `tests` (incl. fixtures), `docs`

Commit tags: diagnosis, report, repair, ui, build, tests, docs

Types (first value) and format: `~/.claude/skills/smart-commit/MESSAGE-FORMAT.md`.
