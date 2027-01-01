//! The repair of one database: compact a copy with the engine, which keeps everything, and rebuild it only if
//! that fails. Every result is compared with the original. The engine is behind `Object`.

use std::fs;
use std::path::Path;

use mdb_core::checks::check_objects;
use mdb_core::database::{Database, ErrorKind};
use mdb_core::header::database_password;
use mdb_core::rebuild::{incident_index, rebuild};
use mdb_core::verify::{differences, row_count, Difference};

use crate::app;
use crate::dao::{compact, Dao};
use crate::object::Object;

/// Where Jet notes the records it dropped while compacting.
const COMPACT_ERRORS: &str = "MSysCompactError";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Settings {
    /// Rebuild without trying to compact, and accept what that loses.
    pub rebuild: bool,
    /// Leave out the index "Id" on STOERUNG.
    pub no_index: bool,
    /// Try everything, keep nothing.
    pub check: bool,
}

/// What the run needs from outside.
pub struct Job<'a> {
    pub source: Vec<u8>,
    pub password: Option<&'a str>,
    /// An empty folder for copies; the caller removes it.
    pub work: &'a Path,
    /// The result, which must not exist yet.
    pub target: &'a Path,
    pub settings: Settings,
}

fn text(path: &Path) -> Result<&str, String> {
    path.to_str().ok_or_else(|| "a path is not valid Unicode".into())
}

fn io(what: &str, error: std::io::Error) -> String {
    format!("{what}: {error}")
}

/// Opens a file the engine wrote, which may or may not carry the password. The flag says whether it does.
fn open_result(path: &Path, password: Option<&str>) -> Result<(Database, bool), String> {
    let bytes = fs::read(path).map_err(|error| io("the result cannot be read", error))?;
    // The reader opens a file that is only locked, not encrypted, without its password
    let guarded = database_password(&bytes).is_some();
    match Database::open(bytes.clone(), None) {
        Ok(database) => Ok((database, guarded)),
        Err(error) if error.kind == ErrorKind::Password => Database::open(bytes, password)
            .map(|database| (database, true))
            .map_err(|error| format!("the result cannot be read: {}", error.message)),
        Err(error) => Err(format!("the result cannot be read: {}", error.message)),
    }
}

fn describe(difference: &Difference) -> String {
    format!(
        "{}: {} rows of the original are missing, {} rows are new",
        difference.table, difference.missing, difference.added
    )
}

/// Notes that compacting added mean that it dropped damaged records.
pub fn nothing_dropped(before: usize, after: usize) -> Result<(), String> {
    match after.saturating_sub(before) {
        0 => Ok(()),
        dropped => Err(format!("the engine discarded {dropped} damaged records")),
    }
}

/// The compacted copy, or why it cannot be used.
fn try_compact<O: Object>(
    engine: &O,
    job: &Job,
    original: &mut Database,
    source: &Path,
    result: &Path,
    log: &mut dyn FnMut(String),
) -> Result<(), String> {
    compact(engine, text(source)?, text(result)?, job.password)?;
    let (mut copy, protected) = open_result(result, job.password)?;
    nothing_dropped(
        row_count(original, COMPACT_ERRORS),
        row_count(&mut copy, COMPACT_ERRORS),
    )?;
    let different = differences(original, &mut copy);
    if different.iter().any(|difference| difference.missing > 0) {
        let lines: Vec<String> = different.iter().map(describe).collect();
        return Err(lines.join("; "));
    }
    for difference in &different {
        log(describe(difference));
    }
    if different.is_empty() {
        let names = original.table_names();
        let rows: usize = names.iter().map(|name| row_count(original, name)).sum();
        log(format!(
            "every one of the {rows} rows in {} tables is in the result",
            names.len()
        ));
    }
    let index = (!job.settings.no_index)
        .then(|| {
            let table = copy.table("STOERUNG").ok()?;
            incident_index(&table, &Database::indexes(&table))
        })
        .flatten();
    let password = job.password.filter(|_| !protected);
    if index.is_none() && password.is_none() {
        return Ok(());
    }
    let mut dao = Dao::open(engine, text(result)?, job.password.filter(|_| protected))?;
    if let Some(index) = index {
        let done = if job.settings.check { "would be" } else { "has been" };
        match mdb_core::rebuild::Target::create_index(&mut dao, "STOERUNG", &index) {
            Ok(()) => log(format!("the index Id on STOERUNG was missing and {done} created")),
            Err(error) => log(format!("! the index Id on STOERUNG cannot be created ({error})")),
        }
    }
    dao.close(password)
}

/// The rebuilt file and whether something is missing in it.
fn try_rebuild<O: Object>(
    engine: &O,
    job: &Job,
    original: &mut Database,
    result: &Path,
    log: &mut dyn FnMut(String),
) -> Result<bool, String> {
    let mut dao = Dao::create(engine, text(result)?, original.ace)?;
    let report = rebuild(original, &mut dao, !job.settings.no_index, |done, total, name| {
        log(format!("[{}/{total}] {name}", done + 1));
    });
    let closed = dao.close(job.password);
    app::summary(&report).into_iter().for_each(&mut *log);
    let mut incomplete = !report.complete();
    if let Err(error) = closed {
        log(format!("! {error}"));
        incomplete = true;
    }
    let (mut copy, protected) = open_result(result, job.password)?;
    if job.password.is_some() && !protected {
        log("! the result has no password: set it in Access".into());
        incomplete = true;
    }
    let different = differences(original, &mut copy);
    for difference in &different {
        log(format!("! {}", describe(difference)));
    }
    if different.is_empty() {
        log("every row that could be read is in the result".into());
    }
    Ok(incomplete || !different.is_empty())
}

/// The own reader cannot open the file, but the engine may: compacting is all that can be done, and
/// without the original's rows the result cannot be compared.
fn unread<O: Object>(engine: &O, job: &Job, why: &str, log: &mut dyn FnMut(String)) -> Result<u8, String> {
    let failed = |more: String| format!("cannot read the file: {why}; {more}");
    if job.settings.rebuild {
        return Err(failed("so it cannot be rebuilt".into()));
    }
    let extension = if app::is_ace(&job.source) { "accdb" } else { "mdb" };
    let copy = job.work.join(format!("source.{extension}"));
    fs::write(&copy, &job.source).map_err(|error| io("cannot make a work copy", error))?;
    let compacted = job.work.join(format!("compacted.{extension}"));
    compact(engine, text(&copy)?, text(&compacted)?, job.password)
        .map_err(|error| failed(format!("the Access engine cannot compact it either: {error}")))?;
    match open_result(&compacted, job.password) {
        Ok((mut result, protected)) => {
            let dropped = row_count(&mut result, COMPACT_ERRORS);
            if dropped > 0 {
                log(format!("! the table {COMPACT_ERRORS} names {dropped} damaged records"));
            }
            if let Some(password) = job.password.filter(|_| !protected) {
                Dao::open(engine, text(&compacted)?, None)?.close(Some(password))?;
            }
        }
        Err(error) => log(format!("! {error}")),
    }
    log(format!(
        "! the original cannot be read ({why}), so the rows are not compared: check the result in Access"
    ));
    deliver(job, &compacted, log)?;
    Ok(2)
}

fn deliver(job: &Job, result: &Path, log: &mut dyn FnMut(String)) -> Result<(), String> {
    if job.settings.check {
        log("check only: nothing was written".into());
    } else {
        // Copying across drives works where renaming does not
        fs::copy(result, job.target).map_err(|error| io("cannot write the result", error))?;
        log(format!("result: {}", job.target.display()));
    }
    Ok(())
}

/// Repairs one database and returns the exit code: 0 = everything arrived, 2 = something is missing.
/// `confirm` is asked before a rebuild that loses objects; `log` hears every line of the run.
pub fn repair<O: Object>(
    engine: &O,
    job: &Job,
    confirm: &mut dyn FnMut(&str) -> bool,
    log: &mut dyn FnMut(String),
) -> Result<u8, String> {
    if app::locked(&job.source, job.password) {
        return Err("the database has a password and it was not given".into());
    }
    let mut original = match Database::open(job.source.clone(), job.password) {
        Ok(original) => original,
        Err(error) => return unread(engine, job, &error.message, log),
    };
    let extension = if original.ace { "accdb" } else { "mdb" };
    // A copy, so that the original is never handed to the engine
    let copy = job.work.join(format!("source.{extension}"));
    fs::write(&copy, &job.source).map_err(|error| io("cannot make a work copy", error))?;
    let compacted = job.work.join(format!("compacted.{extension}"));
    let mut result = None;
    if !job.settings.rebuild {
        match try_compact(engine, job, &mut original, &copy, &compacted, log) {
            Ok(()) => {
                log("compacted with the Access engine: tables, queries, forms, reports and VBA are kept".into());
                result = Some((compacted, 0));
            }
            Err(error) => log(format!("! the Access engine cannot compact the file: {error}")),
        }
    }
    let (path, code) = match result {
        Some(result) => result,
        None => {
            let mut objects_lost = false;
            if let (Some(lost), _) = check_objects(&mut original) {
                let count = lost.forms + lost.reports + lost.macros + lost.modules;
                objects_lost = count > 0;
                let question = format!(
                    "Rebuilding loses {} forms, {} reports, {} macros and {} VBA modules. Go on?",
                    lost.forms, lost.reports, lost.macros, lost.modules
                );
                if count > 0 && !job.settings.rebuild && !job.settings.check && !confirm(&question) {
                    return Err("cancelled, rebuilding would lose objects; --rebuild allows it".into());
                }
            }
            let rebuilt = job.work.join(format!("rebuilt.{extension}"));
            let incomplete = try_rebuild(engine, job, &mut original, &rebuilt, log)?;
            (rebuilt, if incomplete || objects_lost { 2 } else { 0 })
        }
    };
    deliver(job, &path, log)?;
    Ok(code)
}
