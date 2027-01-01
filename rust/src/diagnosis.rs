//! Runs the enabled checks and builds the result the page shows.

use serde_json::{json, Value};

use crate::checks::{check_header, check_incident, check_names, check_objects, check_table, Options, CHECK_IDS};
use crate::database::{Database, ErrorKind, ReadError};
use crate::errors::described;
use crate::header;
use crate::message::{message, sorted, Finding, Severity};

/// Page 0 is all the header checks need.
const HEADER_BYTES: usize = 4096;

fn encrypted_result(start: &[u8], size: usize, error: &ReadError, password: Option<&str>) -> Option<Value> {
    if !header::is_encrypted(start) {
        return None;
    }
    let findings = sorted(check_header(start, size));
    if error.kind != ErrorKind::Password {
        return Some(json!({ "error": message("worker.encryptionUnsupported"), "findings": findings }));
    }
    let wrong = password.is_some_and(|password| !password.is_empty());
    let (key, state) = if wrong {
        ("worker.passwordWrong", "wrong")
    } else {
        ("worker.passwordNeeded", "needed")
    };
    Some(json!({ "error": message(key), "findings": findings, "password": state }))
}

/// Header findings for a file the reader refused, plus the reader's own reason when the header looks fine.
fn unreadable(start: &[u8], size: usize, error: &ReadError) -> Value {
    let mut found = check_header(start, size);
    if !found.iter().any(|finding| finding.severity == Severity::Error) {
        let values = json!({ "described": described(error) });
        found.push(Finding::new("header", Severity::Error, "header.unreadable").values(values));
    }
    json!({ "error": message("worker.unreadable"), "findings": sorted(found) })
}

/// The `WorkerResult` of `src/core/report.ts`. `progress` hears of every table before it is read.
pub fn diagnose(
    bytes: Vec<u8>,
    options: Options,
    password: Option<&str>,
    mut progress: impl FnMut(usize, usize, &str),
) -> Value {
    let size = bytes.len();
    let start = bytes[..size.min(HEADER_BYTES)].to_vec();
    let mut database = match Database::open(bytes, password) {
        Ok(database) => database,
        Err(error) => {
            return encrypted_result(&start, size, &error, password)
                .unwrap_or_else(|| unreadable(&start, size, &error));
        }
    };
    let names = database.table_names();
    let mut tables = Vec::with_capacity(names.len());
    let mut found: Vec<Finding> = Vec::new();
    for (done, name) in names.iter().enumerate() {
        progress(done, names.len(), name);
        let (table, table_findings) = check_table(&mut database, name, options);
        tables.push(table);
        found.extend(table_findings);
    }
    let mut lost = None;
    let mut incident = "absent";
    if options.on("header") {
        found.extend(check_header(&start, size));
    }
    if options.on("objects") {
        let (objects, object_findings) = check_objects(&mut database);
        lost = objects;
        found.extend(object_findings);
    }
    if options.on("names") {
        found.extend(check_names(&tables));
    }
    if options.on("incident") {
        let (state, finding) = check_incident(&tables);
        incident = state;
        found.extend(finding);
    }
    // Grouped by check in the order of CHECK_IDS before the sort by severity
    found.sort_by_key(|finding| finding.check_index());
    let damaged = found.iter().any(|finding| finding.severity == Severity::Error);
    let verdict = if damaged {
        "damaged"
    } else if options.on("tables") {
        "rescuable"
    } else {
        "unchecked"
    };
    let checks: Vec<&str> = CHECK_IDS.into_iter().filter(|id| options.on(id)).collect();
    json!({ "report": {
        "verdict": verdict,
        "file": header::file_facts(&start, size),
        "tables": tables.iter().map(|table| table.to_json()).collect::<Vec<_>>(),
        "findings": sorted(found),
        "lost": lost.map(|lost| lost.to_json()),
        "incidentTable": incident,
        "checks": checks,
    } })
}
