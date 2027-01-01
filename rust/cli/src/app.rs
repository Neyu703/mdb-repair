//! Arguments, file names, the checks before a run and the text of the result. Reads only the file system.

use std::fs;
use std::path::{Path, PathBuf};

use mdb_core::database::{Database, ErrorKind};
use mdb_core::header::database_password;
use mdb_core::rebuild::Report;

use crate::repair::Settings;

pub const USAGE: &str = "\
Repairs Access databases that Access can no longer open.

Usage:  mdb-rebuild [database or folder …] [options]

Without arguments the program asks what to do. Files can be dragged onto the program.

  --check             Try everything and write only a log, no database.
  --rebuild           Do not compact; build a new database from the readable content.
  --no-index          Do not create the index Id on STOERUNG.
  --target <folder>   Put the result and the log there instead of next to the original.
  --password <word>   Database password. Better leave it out: the program then asks, hidden.
  --no-pause          No questions and no waiting at the end.

A copy is compacted with the Access engine first, which keeps everything. Only if that fails is the
database rebuilt. The original is only read. The result is <name>_repaired, with a .log file.
Exit code: 0 = everything arrived, 2 = something is missing (see the log), 1 = failed.";

/// The largest file Access handles.
const LIMIT: u64 = 2 << 30;
const NEAR_LIMIT: u64 = LIMIT / 10 * 9;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Options {
    pub sources: Vec<PathBuf>,
    pub target: Option<PathBuf>,
    pub password: Option<String>,
    pub settings: Settings,
    pub pause: bool,
}

/// `Ok(None)` means: show the help.
pub fn options(args: impl IntoIterator<Item = String>) -> Result<Option<Options>, String> {
    let mut args = args.into_iter();
    let mut found = Options {
        pause: true,
        ..Options::default()
    };
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(format!("{arg} needs a value"));
        match arg.as_str() {
            "--help" | "-h" | "/?" => return Ok(None),
            "--no-pause" => found.pause = false,
            "--check" => found.settings.check = true,
            "--rebuild" => found.settings.rebuild = true,
            "--no-index" => found.settings.no_index = true,
            "--target" => found.target = Some(value()?.into()),
            "--password" => found.password = Some(value()?),
            _ if arg.starts_with('-') => return Err(format!("unknown option {arg}")),
            _ => found.sources.push(PathBuf::from(arg)),
        }
    }
    Ok(Some(found))
}

/// The databases of a folder, without earlier results.
pub fn databases(folder: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            let extension = path.extension().and_then(|e| e.to_str()).unwrap_or_default();
            let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
            path.is_file()
                && ["mdb", "accdb"].iter().any(|e| extension.eq_ignore_ascii_case(e))
                && !name.contains("_repaired")
        })
        .collect();
    found.sort();
    found
}

/// Folders become the databases in them.
pub fn expand(sources: &[PathBuf]) -> Vec<PathBuf> {
    sources
        .iter()
        .flat_map(|source| {
            if source.is_dir() {
                databases(source)
            } else {
                vec![source.clone()]
            }
        })
        .collect()
}

/// The answer to the start menu: a number of `found`, "a" for all, a path, or nothing for the only file.
/// A leading "c" asks for a check. `None` cancels.
pub fn choose(answer: &str, found: &[PathBuf]) -> Option<(Vec<PathBuf>, bool)> {
    let answer = answer.trim();
    let (check, rest) = match answer.split_once(' ') {
        Some((first, rest)) if first.eq_ignore_ascii_case("c") => (true, rest.trim()),
        _ if answer.eq_ignore_ascii_case("c") => (true, ""),
        _ => (false, answer),
    };
    let rest = rest.trim_matches('"');
    let chosen = if rest.is_empty() {
        match found {
            [only] => vec![only.clone()],
            _ => return None,
        }
    } else if rest.eq_ignore_ascii_case("a") {
        found.to_vec()
    } else if let Ok(number) = rest.parse::<usize>() {
        vec![found.get(number.checked_sub(1)?)?.clone()]
    } else {
        vec![PathBuf::from(rest)]
    };
    Some((chosen, check))
}

/// What the header and size of the file already tell. An error means that no repair can help.
pub fn precheck(start: &[u8], size: u64) -> Result<Vec<String>, String> {
    let signature = start.get(4..19).unwrap_or_default();
    if signature != b"Standard Jet DB" && signature != b"Standard ACE DB" {
        return Err(
            "no Access file header: not an Access database, or its start is destroyed. Only a backup helps".into(),
        );
    }
    if size > LIMIT {
        return Err("the file is larger than 2 GB, which Access cannot open".into());
    }
    let mut warnings = Vec::new();
    if size >= NEAR_LIMIT {
        warnings.push("the file is close to the limit of 2 GB".into());
    }
    let page = if start.get(0x14) == Some(&0) { 2048 } else { 4096 };
    if !size.is_multiple_of(page) {
        warnings.push("the file is not a whole number of pages: probably cut off, data may be missing".into());
    }
    Ok(warnings)
}

/// Whether the header names the .accdb format.
pub fn is_ace(start: &[u8]) -> bool {
    start.get(4..19) == Some(b"Standard ACE DB")
}

/// Whether the file may only be repaired with a password that was not given, or wrongly.
pub fn locked(bytes: &[u8], password: Option<&str>) -> bool {
    if database_password(bytes).is_some_and(|real| password != Some(real.as_str())) {
        return true;
    }
    Database::open(bytes.to_vec(), password).is_err_and(|error| error.kind == ErrorKind::Password)
}

/// The lock file Access keeps next to an open database, if there is one.
pub fn lock_file(source: &Path) -> Option<PathBuf> {
    ["ldb", "laccdb"]
        .iter()
        .map(|extension| source.with_extension(extension))
        .find(|path| path.exists())
}

/// The work folder needs up to three copies, the target folder one with room to spare.
pub fn enough_space(size: u64, work: Option<u64>, target: Option<u64>) -> Result<(), String> {
    for (free, needed, what) in [(work, size * 3, "temporary"), (target, size + size / 2, "target")] {
        if free.is_some_and(|free| free < needed) {
            return Err(format!(
                "not enough space in the {what} folder: about {} MB needed",
                needed / (1 << 20) + 1
            ));
        }
    }
    Ok(())
}

/// The first of `<name>_repaired`, `<name>_repaired_2` … that does not exist with its log. A check only has the log.
pub fn target_path(options: &Options, source: &Path, ace: bool) -> PathBuf {
    let folder = options
        .target
        .as_deref()
        .or_else(|| source.parent())
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let name = source
        .file_stem()
        .map_or_else(String::new, |stem| stem.to_string_lossy().into_owned());
    let extension = if ace { "accdb" } else { "mdb" };
    let kind = if options.settings.check { "check" } else { "repaired" };
    let mut number = 1;
    loop {
        let suffix = if number == 1 {
            String::new()
        } else {
            format!("_{number}")
        };
        let path = folder.join(format!("{name}_{kind}{suffix}.{extension}"));
        if !path.exists() && !path.with_extension("log").exists() {
            return path;
        }
        number += 1;
    }
}

pub fn summary(report: &Report) -> Vec<String> {
    let mut lines = Vec::new();
    for table in &report.tables {
        let mut line = match &table.error {
            Some(error) => format!("{}: MISSING ({error})", table.name),
            None => format!("{}: {} of {} rows", table.name, table.written, table.header_rows),
        };
        if table.rejected > 0 {
            line += &format!(", {} refused", table.rejected);
        }
        if !table.damaged.is_empty() {
            line += &format!(", values lost in {}", table.damaged.join(", "));
        }
        lines.push(line);
    }
    lines.extend(report.warnings.iter().map(|warning| format!("! {warning}")));
    lines
}

/// What a lock file means for the run: the warning, and 2 when the copy misses later entries.
pub fn lock_state(alone: bool) -> (&'static str, u8) {
    if alone {
        (
            "a lock file exists but nothing has the database open: probably left over after a crash",
            0,
        )
    } else {
        (
            "the database is open right now: the copy is a snapshot, later entries are missing",
            2,
        )
    }
}

/// Of several files, the failure counts before the loss.
pub fn worst(codes: &[u8]) -> u8 {
    [1, 2].into_iter().find(|code| codes.contains(code)).unwrap_or(0)
}
