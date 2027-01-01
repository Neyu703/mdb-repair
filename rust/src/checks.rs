//! The eight checks. Row checks are fed one row at a time, so no table is ever held in memory.

use std::collections::HashSet;

use serde_json::{json, Value};

use crate::database::{plain, Cell, Column, Database, Kind, ReadError, Table as Source};
use crate::errors::{described, explain, raw};
use crate::header;
use crate::message::{list, message, quoted, with, Finding, Severity};

pub const CHECK_IDS: [&str; 8] = [
    "header", "tables", "columns", "keys", "values", "objects", "names", "incident",
];
const SAMPLES: usize = 5;
/// Text sizes are bytes: at most 255 characters, two bytes each from Jet 4 on.
const MAX_TEXT_BYTES: u16 = 510;
const MAX_NAME_LENGTH: usize = 64;
const INCIDENT: &str = "STOERUNG";
const RESERVED: [&str; 20] = [
    "DATE", "TIME", "NAME", "VALUE", "USER", "LEVEL", "TEXT", "NUMBER", "ORDER", "GROUP", "KEY", "INDEX", "TABLE",
    "POSITION", "YEAR", "MONTH", "DAY", "SECTION", "COUNT", "SUM",
];

#[derive(Clone, Copy)]
pub struct Options {
    /// In the order of `CHECK_IDS`.
    pub enabled: [bool; 8],
    /// The key and value checks look at this many rows per table at most, 0 = all.
    pub row_limit: usize,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            enabled: [true; 8],
            row_limit: 0,
        }
    }
}

impl Options {
    pub fn on(&self, check: &str) -> bool {
        CHECK_IDS
            .iter()
            .position(|id| *id == check)
            .is_some_and(|index| self.enabled[index])
    }

    fn reads_rows(&self) -> bool {
        ["tables", "columns", "keys", "values"]
            .iter()
            .any(|check| self.on(check))
    }
}

pub struct Table {
    pub name: String,
    pub columns: Vec<String>,
    pub header_rows: u32,
    pub read_rows: u32,
    pub error: Option<Value>,
}

impl Table {
    pub fn to_json(&self) -> Value {
        json!({ "name": self.name, "columns": self.columns, "headerRows": self.header_rows, "readRows": self.read_rows, "error": self.error })
    }
}

#[derive(Clone, Copy, PartialEq)]
enum KeyKind {
    Auto,
    Id,
}

/// AutoNumber columns must be unique. Integer columns named ID, <Table>ID or <Table>_ID count as primary keys
/// too; other *_ID columns are usually foreign keys, where repeats and gaps are normal.
fn key_kind(table: &str, column: &Column) -> Option<KeyKind> {
    if column.auto_number {
        return Some(KeyKind::Auto);
    }
    let name = column.name.to_uppercase();
    let own = table.to_uppercase();
    let is_id = name == "ID" || name == format!("{own}ID") || name == format!("{own}_ID");
    let integer = matches!(column.kind, Kind::Byte | Kind::Integer | Kind::Long | Kind::BigInt);
    (is_id && integer).then_some(KeyKind::Id)
}

fn key_text(value: &Cell) -> Option<String> {
    match value {
        Cell::Null => None,
        Cell::Text(v) => Some(v.clone()),
        other => Some(plain(other.clone()).to_string()),
    }
}

#[derive(Default)]
struct Keys {
    seen: HashSet<String>,
    repeated: HashSet<String>,
    samples: Vec<String>,
    nulls: usize,
    duplicates: usize,
}

impl Keys {
    fn add(&mut self, value: &Cell) {
        let Some(text) = key_text(value) else {
            self.nulls += 1;
            return;
        };
        if self.seen.insert(text.clone()) {
            return;
        }
        self.duplicates += 1;
        if self.repeated.insert(text.clone()) && self.samples.len() < SAMPLES {
            self.samples.push(text);
        }
    }
}

/// Access stores dates from 1.1.100 to 31.12.9999; anything else means the bytes are not a date.
pub fn is_impossible_date(days: f64) -> bool {
    !(-657_434.0..2_958_466.0).contains(&days)
}

/// Tab, line feed and carriage return are normal in memos; other control characters and U+FFFD are not.
pub fn is_garbled(text: &str) -> bool {
    text.chars()
        .any(|c| matches!(c, '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffd}'))
}

#[derive(Default, Clone, Copy)]
struct Hits {
    count: usize,
    first: usize,
}

impl Hits {
    fn add(&mut self, row: usize) {
        if self.count == 0 {
            self.first = row;
        }
        self.count += 1;
    }
}

struct Columns {
    keys: Vec<Option<(KeyKind, Keys)>>,
    values: Vec<Hits>,
    lost: Vec<Hits>,
    rows: usize,
}

impl Columns {
    fn new(def: &Source, options: Options) -> Self {
        let keys = def
            .columns
            .iter()
            .map(|column| {
                options
                    .on("keys")
                    .then(|| key_kind(&def.name, column))
                    .flatten()
                    .map(|kind| (kind, Keys::default()))
            })
            .collect();
        let count = def.columns.len();
        Self {
            keys,
            values: vec![Hits::default(); count],
            lost: vec![Hits::default(); count],
            rows: 0,
        }
    }

    fn add(&mut self, row: &[Cell], lost: &[usize], options: Options) {
        self.rows += 1;
        for &index in lost {
            self.lost[index].add(self.rows);
        }
        if options.row_limit > 0 && self.rows > options.row_limit {
            return;
        }
        for (index, value) in row.iter().enumerate() {
            if let Some((_, keys)) = self.keys[index].as_mut() {
                keys.add(value);
            }
            let odd = match value {
                Cell::DateTime(days) => is_impossible_date(*days),
                Cell::Text(text) => is_garbled(text),
                _ => false,
            };
            if options.on("values") && odd {
                self.values[index].add(self.rows);
            }
        }
    }
}

fn column_findings(def: &Source, columns: &Columns, options: Options) -> Vec<Finding> {
    let mut found = Vec::new();
    let table = def.name.as_str();
    if options.on("columns") {
        for (column, hits) in def.columns.iter().zip(&columns.lost).filter(|(_, hits)| hits.count > 0) {
            let values =
                json!({ "affected": with("values.affected", json!({ "count": hits.count })), "row": hits.first });
            found.push(
                Finding::new("columns", Severity::Error, "columns.unreadable")
                    .values(values)
                    .table(table)
                    .column(&column.name),
            );
        }
        for column in &def.columns {
            if column.kind == Kind::Text && (column.size == 0 || column.size > MAX_TEXT_BYTES) {
                let values = json!({ "size": column.size, "max": MAX_TEXT_BYTES });
                found.push(
                    Finding::new("columns", Severity::Warning, "columns.implausible")
                        .values(values)
                        .table(table)
                        .column(&column.name),
                );
            }
        }
        for (kind, key) in [(Kind::Complex, "columns.complex"), (Kind::Ole, "columns.ole")] {
            let names: Vec<&str> = def
                .columns
                .iter()
                .filter(|c| c.kind == kind)
                .map(|c| c.name.as_str())
                .collect();
            if !names.is_empty() {
                found.push(
                    Finding::new("columns", Severity::Info, key)
                        .values(json!({ "columns": quoted(&names, SAMPLES) }))
                        .table(table),
                );
            }
        }
    }
    for (column, entry) in def.columns.iter().zip(&columns.keys) {
        let Some((kind, keys)) = entry else { continue };
        if keys.duplicates > 0 {
            let repeated = with(
                "keys.repeatedRows",
                json!({ "count": keys.duplicates, "samples": keys.samples.join(", ") }),
            );
            let (severity, key) = match kind {
                KeyKind::Auto => (Severity::Error, "keys.autoDuplicate"),
                KeyKind::Id => (Severity::Warning, "keys.idDuplicate"),
            };
            found.push(
                Finding::new("keys", severity, key)
                    .values(json!({ "repeated": repeated }))
                    .table(table)
                    .column(&column.name),
            );
        }
        if keys.nulls > 0 {
            found.push(
                Finding::new("keys", Severity::Warning, "keys.empty")
                    .values(json!({ "count": keys.nulls }))
                    .table(table)
                    .column(&column.name),
            );
        }
    }
    for (column, hits) in def
        .columns
        .iter()
        .zip(&columns.values)
        .filter(|(_, hits)| hits.count > 0)
    {
        let key = if column.kind == Kind::DateTime {
            "values.impossibleDate"
        } else {
            "values.garbled"
        };
        let values = json!({ "affected": with("values.affected", json!({ "count": hits.count })), "row": hits.first });
        found.push(
            Finding::new("values", Severity::Warning, key)
                .values(values)
                .table(table)
                .column(&column.name),
        );
    }
    found
}

pub(crate) fn error_finding(table: &str, key: &str, error: &ReadError) -> Finding {
    let explained = explain(error);
    // Only a damaged table warns that the repair script may abort; "unsupported" says the file may be fine
    let (severity, consequence) = if explained.damage {
        (Severity::Error, message("tables.consequence"))
    } else {
        (Severity::Warning, Value::from(""))
    };
    let values = json!({ "text": message(explained.key), "consequence": consequence, "raw": error.message });
    Finding::new("tables", severity, key).values(values).table(table)
}

fn count_finding(table: &str, header_rows: u32, read_rows: u32) -> Option<Finding> {
    if read_rows < header_rows {
        let values = json!({
            "headerRows": with("units.rows", json!({ "count": header_rows })),
            "readRows": read_rows,
            "stuck": with("tables.rowsOnBadPages", json!({ "count": header_rows - read_rows })),
        });
        return Some(
            Finding::new("tables", Severity::Error, "tables.rowsMissing")
                .values(values)
                .table(table),
        );
    }
    (read_rows > header_rows).then(|| {
        let values =
            json!({ "readRows": with("units.rows", json!({ "count": read_rows })), "headerRows": header_rows });
        Finding::new("tables", Severity::Warning, "tables.countOutdated")
            .values(values)
            .table(table)
    })
}

/// Reads one table once and runs all table checks on it.
pub fn check_table(database: &mut Database, name: &str, options: Options) -> (Table, Vec<Finding>) {
    let def = match database.table(name) {
        Ok(def) => def,
        Err(error) => {
            let found = options
                .on("tables")
                .then(|| error_finding(name, "tables.definitionUnreadable", &error));
            let table = Table {
                name: name.to_owned(),
                columns: Vec::new(),
                header_rows: 0,
                read_rows: 0,
                error: Some(raw(&error)),
            };
            return (table, found.into_iter().collect());
        }
    };
    let mut columns = Columns::new(&def, options);
    let mut read_error = None;
    if options.reads_rows() {
        // Without the tables check nothing needs the rows past the limit
        let stop = if options.on("tables") || options.row_limit == 0 {
            usize::MAX
        } else {
            options.row_limit
        };
        read_error = database.for_each_row(&def, |row, lost| {
            columns.add(&row, lost, options);
            columns.rows < stop
        });
    }
    let header_rows = def.header_rows;
    let mut found = Vec::new();
    let mut table = Table {
        name: name.to_owned(),
        columns: def.columns.iter().map(|column| column.name.clone()).collect(),
        header_rows,
        // Without the tables check the rows are not verified, so unchecked tables do not look damaged
        read_rows: header_rows,
        error: None,
    };
    if options.on("tables") {
        table.read_rows = u32::try_from(columns.rows).unwrap_or(u32::MAX);
        match &read_error {
            Some(error) if columns.rows == 0 => {
                table.error = Some(raw(error));
                found.push(error_finding(name, "tables.unreadable", error));
            }
            _ => {
                table.error = read_error.as_ref().map(raw).or_else(|| {
                    (table.read_rows < header_rows).then(|| {
                        with(
                            "tables.missingWhileReading",
                            json!({ "count": header_rows - table.read_rows }),
                        )
                    })
                });
                found.extend(count_finding(name, header_rows, table.read_rows));
            }
        }
    }
    found.extend(column_findings(&def, &columns, options));
    (table, found)
}

#[derive(Default, Debug, PartialEq)]
pub struct Lost {
    pub queries: usize,
    pub forms: usize,
    pub reports: usize,
    pub macros: usize,
    pub modules: usize,
    pub relationships: usize,
}

impl Lost {
    pub fn to_json(&self) -> Value {
        json!({
            "queries": self.queries, "forms": self.forms, "reports": self.reports,
            "macros": self.macros, "modules": self.modules, "relationships": self.relationships,
        })
    }
}

/// The text cells of the named columns of a system table.
fn system_rows(database: &mut Database, table: &str, columns: &[&str]) -> Result<Vec<Vec<Cell>>, ReadError> {
    let def = database.table(table)?;
    let indexes: Vec<Option<usize>> = columns
        .iter()
        .map(|name| def.columns.iter().position(|c| c.name == *name))
        .collect();
    let mut rows = Vec::new();
    let error = database.for_each_row(&def, |row, _| {
        rows.push(
            indexes
                .iter()
                .map(|index| index.and_then(|i| row.get(i).cloned()).unwrap_or(Cell::Null))
                .collect(),
        );
        true
    });
    error.map_or(Ok(rows), Err)
}

fn text(cell: &Cell) -> &str {
    match cell {
        Cell::Text(value) => value,
        _ => "",
    }
}

pub(crate) struct Object {
    pub(crate) name: String,
    pub(crate) kind: i64,
    pub(crate) database: String,
}

fn read_objects(database: &mut Database) -> Result<Vec<Object>, ReadError> {
    Ok(system_rows(database, "MSysObjects", &["Name", "Type", "Database"])?
        .iter()
        .map(|row| {
            let kind = match row[1] {
                Cell::Integer(value) => value,
                _ => 0,
            };
            Object {
                name: text(&row[0]).to_owned(),
                kind,
                database: text(&row[2]).to_owned(),
            }
        })
        .collect())
}

// Object types in MSysObjects (Access internals, stable since Jet 3)
const TABLE: i64 = 1;
const ODBC_LINK: i64 = 4;
const QUERY: i64 = 5;
const LINK: i64 = 6;
const FORM: i64 = -32768;
const REPORT: i64 = -32764;
const MACRO: i64 = -32766;
const MODULE: i64 = -32761;

fn count_relationships(database: &mut Database) -> Result<usize, ReadError> {
    if !database.has_table("MSysRelationships") {
        return Ok(0);
    }
    // One row per column pair, so count the relationship names
    let names: HashSet<String> = system_rows(database, "MSysRelationships", &["szRelationship"])?
        .iter()
        .map(|row| text(&row[0]).to_owned())
        .filter(|name| !name.starts_with("MSys"))
        .collect();
    Ok(names.len())
}

fn objects(database: &mut Database) -> Result<(Lost, Vec<Finding>), ReadError> {
    let all = read_objects(database)?;
    let relationships = count_relationships(database)?;
    Ok(object_findings(&all, relationships))
}

pub(crate) fn object_findings(all: &[Object], relationships: usize) -> (Lost, Vec<Finding>) {
    // "~sq_…" are hidden queries behind forms and reports; they disappear together with them
    let count = |kind| {
        all.iter()
            .filter(|o| !o.name.starts_with('~') && o.kind == kind)
            .count()
    };
    let lost = Lost {
        queries: count(QUERY),
        forms: count(FORM),
        reports: count(REPORT),
        macros: count(MACRO),
        modules: count(MODULE),
        relationships,
    };
    let names = |kind| {
        all.iter()
            .filter(|o| o.kind == kind)
            .map(|o| o.name.as_str())
            .collect::<Vec<_>>()
    };
    let mut found = Vec::new();
    let linked = names(LINK);
    if !linked.is_empty() {
        let mut sources: Vec<&str> = Vec::new();
        for object in all.iter().filter(|o| o.kind == LINK && !o.database.is_empty()) {
            if !sources.contains(&object.database.as_str()) {
                sources.push(&object.database);
            }
        }
        let from = if sources.is_empty() {
            Value::from("")
        } else {
            with("objects.linkedFrom", json!({ "sources": quoted(&sources, 3) }))
        };
        let values = json!({ "located": with("objects.notInFile", json!({ "count": linked.len() })), "names": quoted(&linked, SAMPLES), "from": from });
        found.push(Finding::new("objects", Severity::Warning, "objects.linked").values(values));
    }
    let odbc = names(ODBC_LINK);
    if !odbc.is_empty() {
        let values = json!({ "located": with("objects.onServer", json!({ "count": odbc.len() })), "names": quoted(&odbc, SAMPLES) });
        found.push(Finding::new("objects", Severity::Warning, "objects.odbc").values(values));
    }
    let leftovers: Vec<&str> = names(TABLE)
        .into_iter()
        .filter(|name| name.to_uppercase().starts_with("~TMP"))
        .collect();
    if !leftovers.is_empty() {
        found.push(
            Finding::new("objects", Severity::Info, "objects.leftovers")
                .values(json!({ "names": quoted(&leftovers, SAMPLES) })),
        );
    }
    let at_risk: Vec<Value> = [
        (lost.forms, "units.forms"),
        (lost.reports, "units.reports"),
        (lost.macros, "units.macros"),
        (lost.modules, "units.modules"),
    ]
    .iter()
    .filter(|(count, _)| *count > 0)
    .map(|(count, key)| with(key, json!({ "count": count })))
    .collect();
    if !at_risk.is_empty() {
        found.push(
            Finding::new("objects", Severity::Info, "objects.fallback").values(json!({ "atRisk": list(at_risk) })),
        );
    }
    (lost, found)
}

pub fn check_objects(database: &mut Database) -> (Option<Lost>, Vec<Finding>) {
    match objects(database) {
        Ok((lost, found)) => (Some(lost), found),
        Err(error) => {
            let finding = Finding::new("objects", Severity::Warning, "objects.catalogUnreadable")
                .values(json!({ "described": described(&error) }));
            (None, vec![finding])
        }
    }
}

pub fn is_forbidden(name: &str) -> bool {
    // Access refuses . ! [ ] ` and control characters in names and a leading space; it trims trailing ones itself
    name.chars()
        .any(|c| matches!(c, '.' | '!' | '[' | ']' | '`') || c < ' ')
        || name.starts_with(' ')
        || name.ends_with(' ')
        || name.encode_utf16().count() > MAX_NAME_LENGTH
}

/// Letters, digits and underscore, not starting with a digit, are usable in SQL without brackets.
pub fn needs_brackets(name: &str) -> bool {
    let mut chars = name.chars();
    let plain =
        chars.next().is_some_and(|c| c.is_alphabetic() || c == '_') && chars.all(|c| c.is_alphanumeric() || c == '_');
    !plain || RESERVED.contains(&name.to_uppercase().as_str())
}

fn duplicates(names: &[String]) -> Vec<&str> {
    let mut seen = HashSet::new();
    let mut repeated: Vec<&str> = Vec::new();
    for name in names {
        if !seen.insert(name.to_uppercase()) && !repeated.contains(&name.as_str()) {
            repeated.push(name);
        }
    }
    repeated
}

fn name_findings(names: &[String], table: Option<&str>, kind: &str) -> Vec<Finding> {
    let forbidden: Vec<&str> = names
        .iter()
        .map(String::as_str)
        .filter(|name| is_forbidden(name))
        .collect();
    let bracketed: Vec<&str> = names
        .iter()
        .map(String::as_str)
        .filter(|name| !is_forbidden(name) && needs_brackets(name))
        .collect();
    [
        (forbidden, Severity::Warning, "names.forbidden"),
        (bracketed, Severity::Info, "names.brackets"),
    ]
    .into_iter()
    .filter(|(found, ..)| !found.is_empty())
    .map(|(found, severity, key)| {
        let finding = Finding::new("names", severity, &format!("{key}.{kind}"))
            .values(json!({ "names": quoted(&found, SAMPLES) }));
        match table {
            Some(table) => finding.table(table),
            None => finding,
        }
    })
    .collect()
}

pub fn check_names(tables: &[Table]) -> Vec<Finding> {
    let names: Vec<String> = tables.iter().map(|t| t.name.clone()).collect();
    let mut found = Vec::new();
    let doubled = duplicates(&names);
    if !doubled.is_empty() {
        found.push(
            Finding::new("names", Severity::Error, "names.duplicateTable")
                .values(json!({ "names": quoted(&doubled, SAMPLES) })),
        );
    }
    found.extend(name_findings(&names, None, "tables"));
    for table in tables {
        let doubled = duplicates(&table.columns);
        if !doubled.is_empty() {
            let values = json!({ "names": quoted(&doubled, SAMPLES) });
            found.push(
                Finding::new("names", Severity::Error, "names.duplicateColumn")
                    .values(values)
                    .table(&table.name),
            );
        }
        found.extend(name_findings(&table.columns, Some(&table.name), "columns"));
    }
    found
}

/// The known case of the incident program: Access reports "Id ist in dieser Tabelle kein Index" for STOERUNG.
pub fn check_incident(tables: &[Table]) -> (&'static str, Option<Finding>) {
    let Some(table) = tables.iter().find(|t| t.name.to_uppercase() == INCIDENT) else {
        return ("absent", None);
    };
    let with_id = table.columns.iter().any(|name| name.to_uppercase() == "ID");
    let (state, severity, key) = if with_id {
        ("with-id", Severity::Info, "incident.detected")
    } else {
        ("without-id", Severity::Warning, "incident.noId")
    };
    (state, Some(Finding::new("incident", severity, key).table(INCIDENT)))
}

pub fn check_header(bytes: &[u8], size: usize) -> Vec<Finding> {
    header::findings(bytes, size)
}

/// Tables that live in another file or on a server; they hold no data of their own.
pub fn linked_tables(database: &mut Database) -> Vec<String> {
    let all = read_objects(database).unwrap_or_default();
    all.into_iter()
        .filter(|object| object.kind == LINK || object.kind == ODBC_LINK)
        .map(|object| object.name)
        .collect()
}
