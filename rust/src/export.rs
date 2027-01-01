//! The readable rows as CSV files, one per table, optionally packed into a ZIP.

use std::collections::HashSet;
use std::fmt::Write as _;
use std::io::{Cursor, Write as _};

use serde_json::{json, Value};
use zip::write::SimpleFileOptions;

use crate::database::{Cell, Database, Table};
use crate::header::{civil_from_days, unix_millis};
use crate::text::base64;

pub struct Request {
    pub file_name: String,
    pub tables: Vec<String>,
    pub zip: bool,
    pub delimiter: char,
}

pub struct Download {
    pub name: String,
    pub kind: &'static str,
    pub data: Vec<u8>,
}

pub struct Export {
    pub tables: Vec<Value>,
    pub download: Option<Download>,
}

/// A number the way JavaScript prints it: exponent form only for very large and very small values.
pub(crate) fn float(value: f64) -> String {
    if value.is_finite() && value != 0.0 && !(1e-6..1e21).contains(&value.abs()) {
        let text = format!("{value:e}");
        return if text.contains("e-") {
            text
        } else {
            text.replace('e', "e+")
        };
    }
    match value {
        v if v == f64::INFINITY => "Infinity".into(),
        v if v == f64::NEG_INFINITY => "-Infinity".into(),
        v => v.to_string(),
    }
}

pub(crate) fn date(days: f64) -> String {
    let Some(millis) = unix_millis(days) else {
        return String::new();
    };
    let (year, month, day) = civil_from_days(millis.div_euclid(86_400_000));
    let seconds = millis.rem_euclid(86_400_000) / 1000;
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
        seconds / 3600,
        seconds / 60 % 60,
        seconds % 60
    )
}

fn cell_text(cell: &Cell) -> String {
    match cell {
        Cell::Null => String::new(),
        Cell::Bool(v) => if *v { "TRUE" } else { "FALSE" }.into(),
        Cell::Integer(v) => v.to_string(),
        Cell::Float(v) => v.to_string(),
        Cell::Double(v) => float(*v),
        Cell::DateTime(days) => date(*days),
        Cell::Binary(data) => base64(data),
        Cell::Text(v) => v.clone(),
    }
}

/// RFC 4180 field.
fn push_field(out: &mut String, value: &str, delimiter: char) {
    if value.contains(['"', '\r', '\n', delimiter]) {
        let _ = write!(out, "\"{}\"", value.replace('"', "\"\""));
    } else {
        out.push_str(value);
    }
}

fn push_line<'a>(out: &mut String, values: impl Iterator<Item = &'a str>, delimiter: char) {
    for (index, value) in values.enumerate() {
        if index > 0 {
            out.push(delimiter);
        }
        push_field(out, value, delimiter);
    }
    out.push_str("\r\n");
}

struct Rescued {
    csv: String,
    rows: usize,
    /// Columns with values that could not be read; their cells are empty.
    damaged: Vec<String>,
}

fn rescue(database: &mut Database, def: &Table, delimiter: char) -> Rescued {
    // With a byte order mark, so Excel reads umlauts correctly
    let mut csv = String::from("\u{feff}");
    push_line(&mut csv, def.columns.iter().map(|c| c.name.as_str()), delimiter);
    let mut rows = 0;
    let mut damaged = vec![false; def.columns.len()];
    database.for_each_row(def, |row, lost| {
        rows += 1;
        for &index in lost {
            damaged[index] = true;
        }
        let texts: Vec<String> = row.iter().map(cell_text).collect();
        push_line(&mut csv, texts.iter().map(String::as_str), delimiter);
        true
    });
    let damaged = def
        .columns
        .iter()
        .zip(damaged)
        .filter(|(_, bad)| *bad)
        .map(|(c, _)| c.name.clone())
        .collect();
    Rescued { csv, rows, damaged }
}

pub(crate) fn base_name(file_name: &str) -> &str {
    file_name
        .rsplit_once('.')
        .filter(|(_, extension)| !extension.is_empty())
        .map_or(file_name, |(base, _)| base)
}

/// Tables whose names only differ in case or in forbidden characters must not overwrite each other.
pub(crate) fn unique_name(name: &str, taken: &mut HashSet<String>) -> String {
    let safe: String = name
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c < ' ' {
                '_'
            } else {
                c
            }
        })
        .collect();
    let mut candidate = safe.clone();
    let mut number = 2;
    while !taken.insert(candidate.to_lowercase()) {
        candidate = format!("{safe}_{number}");
        number += 1;
    }
    candidate
}

fn pack(files: &[(String, Vec<u8>)]) -> zip::result::ZipResult<Vec<u8>> {
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        writer.start_file(name.as_str(), SimpleFileOptions::default())?;
        writer.write_all(data)?;
    }
    Ok(writer.finish()?.into_inner())
}

pub fn export(database: &mut Database, request: &Request) -> zip::result::ZipResult<Export> {
    let mut taken = HashSet::new();
    let mut tables = Vec::new();
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    for name in &request.tables {
        let Ok(def) = database.table(name) else {
            tables.push(json!({ "name": name, "rows": 0, "headerRows": 0, "damaged": [], "unreadable": true }));
            continue;
        };
        let rescued = rescue(database, &def, request.delimiter);
        tables.push(json!({ "name": name, "rows": rescued.rows, "headerRows": def.header_rows, "damaged": rescued.damaged, "unreadable": false }));
        files.push((
            format!("{}.csv", unique_name(name, &mut taken)),
            rescued.csv.into_bytes(),
        ));
    }
    let base = base_name(&request.file_name);
    let download = if files.is_empty() {
        None
    } else if request.zip {
        Some(Download {
            name: format!("{base}_tables.zip"),
            kind: "application/zip",
            data: pack(&files)?,
        })
    } else {
        let (name, data) = files.swap_remove(0);
        Some(Download {
            name: format!("{base}_{name}"),
            kind: "text/csv;charset=utf-8",
            data,
        })
    };
    Ok(Export { tables, download })
}
