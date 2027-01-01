//! Arguments, file names and the text of the result. No I/O besides looking whether a file exists.

use std::path::{Path, PathBuf};

use mdb_core::rebuild::Report;

pub const USAGE: &str = "\
Builds a new Access database from the readable content of a damaged one.

Usage:  mdb-rebuild <database> [--target <folder>] [--password <word>] [--no-pause]

The original is only read. The result is <name>_rebuilt.mdb or .accdb next to it, with a .log file.
Exit code: 0 = everything arrived, 2 = built, but something is missing (see the log), 1 = failed.";

#[derive(Debug, Default, PartialEq)]
pub struct Options {
    pub source: PathBuf,
    pub target: Option<PathBuf>,
    pub password: Option<String>,
    pub pause: bool,
}

/// `Ok(None)` means: show the help.
pub fn options(args: impl IntoIterator<Item = String>) -> Result<Option<Options>, String> {
    let mut args = args.into_iter();
    let mut found = Options {
        pause: true,
        ..Options::default()
    };
    let mut source = None;
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(format!("{arg} needs a value"));
        match arg.as_str() {
            "--help" | "-h" | "/?" => return Ok(None),
            "--no-pause" => found.pause = false,
            "--target" => found.target = Some(value()?.into()),
            "--password" => found.password = Some(value()?),
            _ if arg.starts_with('-') => return Err(format!("unknown option {arg}")),
            _ if source.is_some() => return Err("give one database at a time".into()),
            _ => source = Some(PathBuf::from(arg)),
        }
    }
    let Some(source) = source else { return Ok(None) };
    found.source = source;
    Ok(Some(found))
}

/// The first of `<name>_rebuilt`, `<name>_rebuilt_2` … that does not exist with its log.
pub fn target_path(options: &Options, ace: bool) -> PathBuf {
    let folder = options
        .target
        .as_deref()
        .or_else(|| options.source.parent())
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let name = options
        .source
        .file_stem()
        .map_or_else(String::new, |stem| stem.to_string_lossy().into_owned());
    let extension = if ace { "accdb" } else { "mdb" };
    let mut number = 1;
    loop {
        let suffix = if number == 1 {
            String::new()
        } else {
            format!("_{number}")
        };
        let path = folder.join(format!("{name}_rebuilt{suffix}.{extension}"));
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

pub fn exit_code(report: &Report) -> u8 {
    if report.complete() {
        0
    } else {
        2
    }
}
