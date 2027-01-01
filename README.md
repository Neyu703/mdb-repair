# mdb-repair

Rescues Access databases (`.mdb`, `.accdb`) that Access no longer opens, for example with "`'Id' is not an index in this table`" or when "Compact and Repair Database" fails. The repair program is a single file, no installation needed.

## Web app

The [browser diagnosis](https://neyu703.github.io/mdb-repair/) checks the file in eight modules, each switchable under "Check options" (presets "Quick" and "Thorough", row limit per table, stored in the browser):

- **File header** (also for unreadable files): Jet 3 to ACE 16, truncated file, 2 GB limit, password or encryption, not an Access file.
- **Tables:** read every row, compare it with the table header, read errors explained in plain words.
- **Columns** (thorough): count the unreadable values per column, unknown types.
- **Keys** (thorough): duplicate or empty values in AutoNumber and ID columns, a typical cause of broken indexes.
- **Values** (thorough): impossible dates, garbled text in text columns.
- **Objects:** queries, forms, reports, macros, VBA and relationships from `MSysObjects`/`MSysRelationships`, linked tables, `~TMP` leftovers.
- **Names:** reserved words, special characters, duplicate table and column names.
- **Incident program:** whether `STOERUNG` has the column `ID` for the index `Id`. The browser cannot read indexes themselves.

Findings can be filtered by error, warning and note, tables searched, and the report downloaded or copied as text or JSON. The readable rows can be downloaded per table as CSV or all together as ZIP, and for encrypted databases (Jet and Access 2007 or newer) the page asks for the password. The file is neither uploaded nor changed; it is read in a web worker, table by table.

The engine is written in Rust and runs as WebAssembly: reading comes from the crate [jetdb](https://crates.io/crates/jetdb), wrapped in `rust/src/database.rs`, the checks are in `rust/src/checks.rs`. A new check goes there plus into `CHECK_IDS`/`CHECK_INFO` (`src/core/report.ts`). On the same test files it checks 20 to 30 times faster than the former JavaScript reader (836 MB: about 8 seconds instead of 4 minutes) and gets more rows out of damaged files.

For development install [Rust](https://rustup.rs) once with `rustup target add wasm32-unknown-unknown` and `cargo install wasm-bindgen-cli --version 0.2.131` (no administrator rights needed), then run `pnpm install --frozen-lockfile` and `pnpm dev` in the project folder. `pnpm test` checks diagnosis, state and UI (the engine itself is tested with `cargo test` in `rust/`), among other things against the synthetic test database `src/core/__fixtures__/sample.mdb` (rebuild it with `scripts/make-fixture.ps1`, needs Access on Windows). `pnpm build` puts the static page into `site/`, see [Deployment](#deployment). Styling comes from the private library `react-lib`, so `pnpm install` needs read access to it; without it only the repair program and the finished page in `site/` can be used.

## Languages (i18n)

The page is available in English and German and switches with the language control in the header. The first visit follows the browser language (fallback English); the choice is stored in `localStorage` and also sets `<html lang>` and the page title. The check engine (`rust/`, runs in the worker) never contains display text: it returns message keys plus values (`rust/src/message.rs`, typed in `src/core/message.ts`), and the UI renders them in the chosen language. The text export and the JSON export use the chosen language too; the JSON additionally keeps the message keys and a `language` field.

- Translations live in `src/i18n/en.json` and `src/i18n/de.json` (flat keys, plurals as `_one`/`_other`). English is the source: the key type is derived from `en.json`, so a missing key fails the type check, and a test compares the key sets and placeholders of both files.
- To add a language: copy `en.json` to `<code>.json`, translate it, and register it in `LANGUAGES` and the resources in `src/i18n/index.ts`.
- The generic part (`createI18n`, `LanguageSwitcher`) comes from `@neyu703/react-lib/i18n` (react-lib 0.9.0); this repo only holds the catalogs, the language list and the message rendering. `i18next` and `react-i18next` are installed here as the lib's peer dependencies.
- The repair program `mdb-rebuild` is English only; it is a console tool, not part of the page.

## Usage

1. Download the repair program from the [page](https://neyu703.github.io/mdb-repair/) or the [latest release](https://github.com/Neyu703/mdb-repair/releases/latest) and put it next to the broken database.
2. Double-click it and type the number of the database (`a` = all, `c ` before it = only check), or drag files or folders onto it. It is not signed, so Windows SmartScreen asks on first start.
3. Next to the original `<name>_repaired.mdb` (or `.accdb`) and a `.log` with the same name are created. The original is only read.

```powershell
.\mdb-rebuild-64.exe 'D:\Data\STOER2000.mdb' --target D:\Repaired
```

Options: `--check` (write only a log), `--rebuild` (do not compact), `--no-index`, `--target <folder>`, `--password <word>` (asked hidden when missing), `--no-pause`, `--help`. Exit code 0 means everything arrived, 2 that something is missing or could not be compared (also when another program had the database open, so the copy is a snapshot), 1 that it failed.

## What happens

It compacts a copy with the Access engine (DAO) first, which keeps everything: tables, indexes, queries, relationships, forms, reports, macros and VBA. Only if that fails or loses rows does it build a new database from what it can read itself, with the same core as the web page. Either way every row of the result is compared with the original. If it cannot read the original at all, it still lets the engine compact it and says that the rows were not compared. If the original has a password, the result has it too.

## What can be lost

Nothing when compacting works. A rebuild carries over tables, rows, AutoNumbers, indexes (a key with duplicate values stays as a plain index), relationships, queries, linked Access and Excel tables (ODBC links are only named, because creating one contacts the server and can open a dialog), field properties and the index `Id` on `STOERUNG`. It cannot carry over forms, reports, macros and VBA and asks before going on without them. Attachments and multiple values become JSON text, some number types become Currency or text; the log names each.

## Requirements

- Windows 10 or 11.
- Use the build that matches the installed Access engine: `mdb-rebuild-32.exe` for 32-bit Office or for `.mdb` with only what Windows brings, `mdb-rebuild-64.exe` for 64-bit Office.
- `.accdb` needs Access or the free "Microsoft Access Database Engine".

## Desktop app

`src-tauri/` wraps the built page (`site/`, the same Rust core) in a Windows app (Tauri) that installs for the current user. The workflow "App" builds the installer (artifact `mdb-repair-setup`); it installs the built app on the runner, drives it through the check of test files and keeps screenshots (`scripts/smoke-app.mjs`). It is released only by a run by hand with "publish"; the release `app-updates` keeps the current installer at the address the page links. At start the app asks the release `app-updates` for a newer version and offers to install it; offline it stays quiet. Locally: `pnpm build`, then `pnpm tauri dev`.

Updates need a signing key that only the owner creates, once, in PowerShell 5.1 without administrator rights. Keep the key file and its password safe: installed apps accept no update signed with another key.

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.tauri" | Out-Null
$key = "$env:USERPROFILE\.tauri\mdb-repair.key"
npx.cmd --yes '@tauri-apps/cli@2.13.1' signer generate -w $key
gh secret set TAURI_SIGNING_PRIVATE_KEY -R Neyu703/mdb-repair --body (Get-Content -Raw $key).Trim()
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R Neyu703/mdb-repair
gh variable set TAURI_UPDATER_PUBKEY -R Neyu703/mdb-repair --body (Get-Content -Raw "$key.pub").Trim()
```

To release the app afterwards:

```powershell
gh workflow run app.yml -R Neyu703/mdb-repair --ref develop -f publish=true
```

## Structure

`rust/` is the core (check engine, rebuild, row comparison), `rust/cli/` the repair program `mdb-rebuild`. The workflow "Rust" builds both bitnesses and releases them on every change on `develop`; its tests use a stand-in for the Access engine, so the writing itself has to be tried on a machine with Access.

## Deployment

`react-lib` is a private repo, so GitHub Actions cannot install it. That is why the page is built locally and the folder `site/` is committed. `.github/workflows/pages.yml` only uploads that folder to GitHub Pages. Before every commit that changes the app: `pnpm test` and `pnpm build`, then commit `site/` too.

## License

MIT, see [LICENSE](LICENSE). Third-party material stays under its own terms, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
