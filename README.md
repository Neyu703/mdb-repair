# mdb-repair

Rescues Access databases (`.mdb`, `.accdb`) that Access no longer opens, for example with "`'Id' is not an index in this table`" or when "Compact and Repair Database" fails. A single file, no installation, no Python.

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

For development install [Rust](https://rustup.rs) once with `rustup target add wasm32-unknown-unknown` and `cargo install wasm-bindgen-cli --version 0.2.131` (no administrator rights needed), then run `pnpm install --frozen-lockfile` and `pnpm dev` in the project folder. `pnpm test` checks diagnosis, state and UI (the engine itself is tested with `cargo test` in `rust/`), among other things against the synthetic test database `src/core/__fixtures__/sample.mdb` (rebuild it with `scripts/make-fixture.ps1`, needs Access on Windows). `pnpm build` puts the static page and the script into `site/`, see [Deployment](#deployment). Styling comes from the private library `react-lib`, so `pnpm install` needs read access to it; without it only the script and the finished page in `site/` can be used.

## Languages (i18n)

The page is available in English and German and switches with the language control in the header. The first visit follows the browser language (fallback English); the choice is stored in `localStorage` and also sets `<html lang>` and the page title. The check engine (`rust/`, runs in the worker) never contains display text: it returns message keys plus values (`rust/src/message.rs`, typed in `src/core/message.ts`), and the UI renders them in the chosen language. The text export and the JSON export use the chosen language too; the JSON additionally keeps the message keys and a `language` field.

- Translations live in `src/i18n/en.json` and `src/i18n/de.json` (flat keys, plurals as `_one`/`_other`). English is the source: the key type is derived from `en.json`, so a missing key fails the type check, and a test compares the key sets and placeholders of both files.
- To add a language: copy `en.json` to `<code>.json`, translate it, and register it in `LANGUAGES` and the resources in `src/i18n/index.ts`.
- The generic part (`createI18n`, `LanguageSwitcher`) comes from `@neyu703/react-lib/i18n` (react-lib 0.9.0); this repo only holds the catalogs, the language list and the message rendering. `i18next` and `react-i18next` are installed here as the lib's peer dependencies.
- The Windows script `MDB_repair.cmd` is English only; it is a console tool, not part of the page.

## Usage

1. Put `MDB_repair.cmd` next to the broken database.
2. Double-click it and choose in the start menu (Enter = 1): `[1]` Repair, `[2]` Check only, `[3]` Repair all databases in the folder, `[O]` more options (target folder, force the fallback route, skip the index fix). For 1 enter the number of the file; if the folder holds only one database, Enter is enough. You can also drag one or more databases onto the `.cmd` (then only 1 and 2 are offered) or drag a file into the window when asked. With several files each one runs on its own with its own log, and an overview follows at the end.
3. Next to the original `<name>_repaired.mdb` and `<name>_repaired.log` are created. If they exist already, the number counts up: `_repaired_2`, `_3` …
4. Open the new file in Access and run "Database Tools → Compact and Repair Database" once; afterwards it is smaller again.

The original is never changed. If something fails, no `_repaired` file is created, only `<name>_repair_error.log` next to the original (or in the target folder).

For shortcuts and automation there are switches, `MDB_repair.cmd /?` shows them. With switches the start menu is skipped.

| Switch | Effect |
| --- | --- |
| `/check` | Check only: read everything and try a compact in the temp folder; only `<name>_check.log` is created |
| `/fallback` | Force the fallback route, skip compacting |
| `/noindex` | Do not create the index `Id` for `STOERUNG` |
| `/target:<folder>` | Result and log go into this folder (created if needed, relative to the database's folder) |
| `/password:<word>` | Password of a protected database for all given files, never in the log; the repaired file gets the same password. The word appears in plain text in the process list, so better leave it out: the script then asks for it, hidden |
| `/nopause` | No questions, no pause at the end |

Example: `MDB_repair.cmd "D:\Data\STOER2000.mdb" "D:\Data\OTHER.mdb" /target:D:\Repaired /nopause`. Put values with blanks or special characters in double quotes. Exit code: 0 = all done, 1 = a file failed, was cancelled or not found, 2 = `/check` found errors.

**Questions on risks** (terminal only): a lock file exists (`[W]ait` until it is gone, `[C]ontinue` anyway as a snapshot, or `[A]bort`), and a fallback route that would lose something (`Y` = go on, Enter = cancel, the file then counts as "cancelled"). With `/fallback` the loss is explicitly wanted; with `/nopause` and without `/fallback` the answer is "no", so nothing is lost unnoticed.

**Password:** if the database is password protected and the script was started without `/password:`, it asks up to three times (hidden input). The password never appears in the log. The repaired file gets it back; if that fails, the script says it has to be set again in Access.

## What happens

1. Pre-checks before anything is copied: lock file (`.ldb`/`.laccdb`, and whether the file is really open), readability and read-only flag, file header (`Standard Jet DB`/`Standard ACE DB`, version from Jet 3 to ACE 16, does the extension fit), truncated file (length not a multiple of the page size), size (warning from 1.8 GB, abort above 2 GB), write permission in the target folder and free space (`%TEMP%` three times the file size, target folder one and a half times; network paths are not checked).
2. Copy the database into `%TEMP%` and verify with SHA-256 that it equals the original.
3. Read tables, indexes and queries and read every row of every table. Reported are unreadable rows (how many were readable before the error), row count according to the table differing from the readable rows, duplicate values in AutoNumber columns (typically break the primary key), a missing index `Id` on `STOERUNG`, and an `MSysCompactError` table left by an earlier lossy compact. Linked tables are reported but not checked. On password errors the script asks for the password or names `/password:…`.
4. **Main route:** compact the copy with the Access engine (DAO), which is the same as "Compact and Repair Database" in Access. Everything is kept: tables, indexes, field properties, queries, relationships, forms, reports, macros and VBA. If the engine discards damaged records (`MSysCompactError` has new entries), the main route counts as failed and the fallback route takes over, so nothing is lost silently.
5. **Fallback route**, only if step 4 fails or with `/fallback`: create a new file, create tables with the same columns and types, copy all rows (AutoNumber columns keep their values), carry over indexes, then carry over field properties, relationships, queries and linked tables with DAO. Columns of a type without a counterpart (such as multi-value fields) are skipped and reported. If something would be lost, it asks first.
6. For `STOERUNG` create the index `Id` on `ID` if it is missing (not with `/noindex`). The incident program expects it, otherwise Access reports "'Id' is not an index in this table".
7. If the original had a password, the repaired file gets the same one.
8. Verify: columns, row count and a checksum of every row over all columns must be identical; row order does not matter (skipped columns count on neither side).
9. Only then place the file next to the original (or in the target folder).

With `/check` only steps 1 to 3 run, plus a trial compact in the temp folder with the comparison of step 8, so you can see beforehand whether the main route works.

Every step appears with time, details and duration in the window and in the log. At the end a block summarises mode, result, duration and all warnings (⚠) and errors (✕).

## What can be lost

Nothing on the main route. Only on the fallback route forms, reports, macros and VBA are missing, because Access keeps them in its own storage that only compacting carries along. Skipped columns are missing as well, and without DAO the linked tables too. The script names everything individually; the web page warns beforehand.

If a program keeps writing to the original, the copy misses all later entries.

## Requirements

- Windows 10 or 11. PowerShell 5.1 is always there.
- For `.mdb` Windows itself is enough. Without Access the script uses Jet and DAO 3.6 of Windows and restarts itself in 32-bit for that.
- For `.accdb` it needs Access or the free "Microsoft Access Database Engine".
- You must be allowed to write in the database's folder (or the folder from `/target:`). The script checks that at the start, and the free space too.

If compiling is blocked, as on some company PCs, it carries on without the compiled part. That is somewhat slower; the log shows the mode.

## Known pitfalls

- If the `.cmd` arrives by mail or download, Windows warns on first start ("Windows protected your PC"). Click "More info → Run anyway", or tick "Unblock" in the file properties beforehand.
- If you start the script from a network path (`\\server\…`), `cmd` reports that UNC paths are not supported. That is harmless, the script still runs. It does not check free space on network paths then.
- A lock file (`.ldb`/`.laccdb`) often stays after a crash. The script says whether the file is really open and asks whether to go on. If it is open, the copy is a snapshot.
- Characters like `%`, `^` or `&` in the password can be altered by `cmd`. Put the password in double quotes or start without `/password`; the script asks itself on password errors. DAO does not understand a `;` in the password, so compacting fails and the fallback route takes over. Databases with user-level security (workgroup file `.mdw`) are not supported.
- The script recognises the German texts of Access error messages (password, workgroup file, database format) next to the English ones, because German Windows engines return German messages.
- `scripts/test-script.ps1` checks the script without Windows and Access (CRLF, syntax, PowerShell 5.1 compatibility, switches and file header): `powershell -NoProfile -File scripts/test-script.ps1`.

## Rebuild program (`mdb-rebuild`)

A Windows program in Rust (`rust/cli/`) that does what the script does. It compacts a copy with the Access engine (DAO) first, which keeps everything, and only if that fails builds a new database from what it can read itself, with the same core as the web page. Either way every row of the result is compared with the original. The original is only read.

```powershell
.\mdb-rebuild-64.exe 'D:\Data\STOER2000.mdb' --target D:\Repaired
```

Started without arguments it lists the databases next to it; files and folders can also be dragged onto it. Options: `--check` (write only a log), `--rebuild` (do not compact), `--no-index`, `--target <folder>`, `--password <word>` (asked hidden when missing), `--no-pause`, `--help`. The result is `<name>_repaired` with a `.log` next to it. Exit code 0 means everything arrived, 2 that something is missing (also when another program had the database open, so the copy is a snapshot), 1 that it failed.

Use the build that matches the installed Access engine: `mdb-rebuild-32.exe` for 32-bit Office or for `.mdb` with only what Windows brings, `mdb-rebuild-64.exe` for 64-bit Office. `.accdb` needs Access or the "Microsoft Access Database Engine".

A rebuild carries over tables, rows, AutoNumbers, indexes (a key with duplicate values stays as a plain index), relationships, queries, linked Access and Excel tables (ODBC links are only named, because creating one contacts the server and can open a dialog), field properties and the index `Id` on `STOERUNG`. It cannot carry over forms, reports, macros and VBA and asks before going on without them. Attachments and multiple values become JSON text, some number types become Currency or text; the log names each.

The program is built by the workflow "Rust" (artifact `mdb-rebuild`) and is not signed, so Windows SmartScreen asks on first start.

## Structure

`public/MDB_repair.cmd` is a batch/PowerShell hybrid: the batch head (`<# : … #>`, a comment for PowerShell) starts PowerShell, which runs the rest of the same file. The loops for copying and checking are embedded C# (`Add-Type`); no compiler needs to be installed, .NET Framework brings it. The file must keep CRLF line endings; `.gitattributes` takes care of that.

Tested with a copy of a `STOER2000.mdb` with 26,884 rows: main route with DAO 16 (3 seconds) and with DAO 3.6 in 32-bit, fallback route with compacting deliberately blocked (about 40 seconds), plus the test database with queries and a relationship on the fallback route. Older runs: network path and without compiler.

## Deployment

`react-lib` is a private repo, so GitHub Actions cannot install it. That is why the page is built locally and the folder `site/` is committed. `.github/workflows/pages.yml` only uploads that folder to GitHub Pages. Before every commit that changes the app: `pnpm test` and `pnpm build`, then commit `site/` too.

## License

MIT, see [LICENSE](LICENSE). Third-party material stays under its own terms, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
