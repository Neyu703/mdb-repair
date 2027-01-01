//! Builds a new database from the readable content of a damaged one. What writes the file is behind
//! `Target`, so everything here runs without an Access engine.

use std::collections::HashSet;

use crate::checks::{check_objects, linked_tables};
use crate::database::{Cell, Database, Index, Kind, LinkedTable, Property, PropertyValue, Query, Relation, Table};
use crate::header::unix_millis;

/// Column types the Access engine can create.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum FieldType {
    Boolean,
    Byte,
    Integer,
    Long,
    Currency,
    Single,
    Double,
    Date,
    Binary(u16),
    Text(u16),
    LongBinary,
    Memo,
    Guid,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Field {
    pub name: String,
    pub kind: FieldType,
    pub auto_number: bool,
}

#[derive(Clone, PartialEq, Debug)]
pub enum Value {
    Null,
    Boolean(bool),
    Integer(i32),
    Single(f32),
    Double(f64),
    /// Days since 30.12.1899.
    Date(f64),
    /// Ten thousandths, as Access stores money.
    Currency(i64),
    Text(String),
    Binary(Vec<u8>),
    /// With braces.
    Guid(String),
}

/// The new database. Errors are messages of the engine, shown as they are.
pub trait Target {
    fn create_table(&mut self, name: &str, fields: &[Field]) -> Result<(), String>;
    /// Adds a row to the table created last.
    fn add_row(&mut self, values: &[Value]) -> Result<(), String>;
    /// Makes the rows of the table created last permanent.
    fn finish_table(&mut self) -> Result<(), String>;
    fn create_index(&mut self, table: &str, index: &Index) -> Result<(), String>;
    fn create_relation(&mut self, relation: &Relation) -> Result<(), String>;
    fn create_query(&mut self, query: &Query) -> Result<(), String>;
    /// Sets a property of a table, or of one of its fields.
    fn set_property(&mut self, table: &str, field: Option<&str>, property: &Property) -> Result<(), String>;
    fn link_table(&mut self, link: &LinkedTable) -> Result<(), String>;
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct TableResult {
    pub name: String,
    pub written: usize,
    /// Rows the engine refused.
    pub rejected: usize,
    /// Row count stored in the damaged file.
    pub header_rows: u32,
    /// Columns with values that could not be read or stored; they are empty.
    pub damaged: Vec<String>,
    /// Why the table is missing altogether.
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    pub tables: Vec<TableResult>,
    /// Everything that differs from the original and is not a lost row.
    pub warnings: Vec<String>,
    /// A linked table is missing in the new file.
    pub unlinked: bool,
}

impl Report {
    /// Whether every table arrived with every row and value, and every link.
    pub fn complete(&self) -> bool {
        !self.unlinked
            && self.tables.iter().all(|table| {
                table.error.is_none()
                    && table.rejected == 0
                    && table.damaged.is_empty()
                    && table.written >= table.header_rows as usize
            })
    }
}

/// The type of the new column, and what to tell the user when it differs from the old one.
pub(crate) fn field_type(kind: Kind, length: u16, precision: u8, scale: u8) -> (FieldType, Option<&'static str>) {
    match kind {
        Kind::Boolean => (FieldType::Boolean, None),
        Kind::Byte => (FieldType::Byte, None),
        Kind::Integer => (FieldType::Integer, None),
        Kind::Long => (FieldType::Long, None),
        Kind::Money => (FieldType::Currency, None),
        Kind::Float => (FieldType::Single, None),
        Kind::Double => (FieldType::Double, None),
        Kind::DateTime => (FieldType::Date, None),
        Kind::Binary => (FieldType::Binary(length.clamp(1, 510)), None),
        Kind::Guid => (FieldType::Guid, None),
        Kind::Text => (FieldType::Text(length.clamp(1, 255)), None),
        Kind::Memo => (FieldType::Memo, None),
        Kind::Ole | Kind::Other => (FieldType::LongBinary, None),
        // The engine cannot create Decimal columns through DAO; Currency holds these without rounding
        Kind::Numeric if scale <= 4 && precision.saturating_sub(scale) <= 14 => {
            (FieldType::Currency, Some("decimal numbers become Currency"))
        }
        Kind::Numeric => (FieldType::Text(50), Some("large decimal numbers become text")),
        Kind::BigInt => (FieldType::Text(20), Some("BigInt numbers become text")),
        Kind::DateTimeExtended => (FieldType::Text(50), Some("extended date/time values become text")),
        Kind::Complex => (
            FieldType::Memo,
            Some("attachments and multiple values become JSON text"),
        ),
    }
}

/// "-12.34" as ten thousandths.
pub(crate) fn currency(text: &str) -> Option<i64> {
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    let fraction = fraction.trim_end_matches('0');
    if fraction.len() > 4 || !fraction.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let whole: i64 = whole.parse().ok().filter(|_| !whole.starts_with(['+', '-']))?;
    let part: i64 = format!("{fraction:0<4}").parse().ok()?;
    let value = whole.checked_mul(10_000)?.checked_add(part)?;
    Some(if negative { -value } else { value })
}

/// Access knows the years 100 to 9999.
fn valid_date(days: f64) -> bool {
    unix_millis(days).is_some() && (-657_434.0..2_958_466.0).contains(&days)
}

/// `None` when the value cannot be stored in the new column, which only damage causes.
pub(crate) fn value(cell: Cell, kind: FieldType) -> Option<Value> {
    Some(match (cell, kind) {
        (Cell::Null, FieldType::Boolean) => Value::Boolean(false),
        (Cell::Null, _) => Value::Null,
        (Cell::Bool(v), FieldType::Boolean) => Value::Boolean(v),
        (Cell::Integer(v), FieldType::Byte | FieldType::Integer | FieldType::Long) => {
            Value::Integer(i32::try_from(v).ok()?)
        }
        (Cell::Integer(v), FieldType::Text(_) | FieldType::Memo) => Value::Text(v.to_string()),
        (Cell::Float(v), FieldType::Single) if v.is_finite() => Value::Single(v),
        (Cell::Double(v), FieldType::Double) if v.is_finite() => Value::Double(v),
        (Cell::DateTime(v), FieldType::Date) if valid_date(v) => Value::Date(v),
        (Cell::Text(v), FieldType::Currency) => Value::Currency(currency(&v)?),
        (Cell::Text(v), FieldType::Guid) => Value::Guid(v),
        (Cell::Text(v), FieldType::Text(limit)) if v.encode_utf16().count() <= usize::from(limit) => Value::Text(v),
        (Cell::Text(v), FieldType::Memo) => Value::Text(v),
        (Cell::Binary(v), FieldType::Binary(limit)) if v.len() <= usize::from(limit) => Value::Binary(v),
        (Cell::Binary(v), FieldType::LongBinary) => Value::Binary(v),
        _ => return None,
    })
}

fn copy_table(database: &mut Database, table: &Table, target: &mut dyn Target, report: &mut Report) -> TableResult {
    let mut result = TableResult {
        name: table.name.clone(),
        header_rows: table.header_rows,
        ..TableResult::default()
    };
    let mut fields = Vec::with_capacity(table.columns.len());
    for column in &table.columns {
        let (kind, note) = field_type(column.kind, column.length, column.precision, column.scale);
        if let Some(note) = note {
            report.warnings.push(format!("{}.{}: {note}", table.name, column.name));
        }
        fields.push(Field {
            name: column.name.clone(),
            kind,
            auto_number: column.auto_number && kind == FieldType::Long,
        });
    }
    if let Err(error) = target.create_table(&table.name, &fields) {
        result.error = Some(error);
        return result;
    }
    let mut damaged = vec![false; fields.len()];
    let mut first_rejection = None;
    let read_error = database.for_each_row(table, |row, lost| {
        for &index in lost {
            damaged[index] = true;
        }
        let values: Vec<Value> = row
            .into_iter()
            .zip(&fields)
            .enumerate()
            .map(|(index, (cell, field))| {
                value(cell, field.kind).unwrap_or_else(|| {
                    damaged[index] = true;
                    Value::Null
                })
            })
            .collect();
        match target.add_row(&values) {
            Ok(()) => result.written += 1,
            Err(error) => {
                result.rejected += 1;
                first_rejection.get_or_insert(error);
            }
        }
        true
    });
    if let Err(error) = target.finish_table() {
        result.written = 0;
        result.error = Some(error);
    }
    if let Some(error) = read_error {
        report.warnings.push(format!(
            "{}: parts of the table are unreadable ({})",
            table.name, error.message
        ));
    }
    if let Some(error) = first_rejection {
        report.warnings.push(format!(
            "{}: {} rows refused, the first because: {error}",
            table.name, result.rejected
        ));
    }
    result.damaged = fields
        .iter()
        .zip(damaged)
        .filter(|(_, bad)| *bad)
        .map(|(field, _)| field.name.clone())
        .collect();
    result
}

/// A damaged file often has duplicate keys; then the index is kept without the uniqueness.
fn create_index(target: &mut dyn Target, table: &str, index: &Index, warnings: &mut Vec<String>) {
    let Err(error) = target.create_index(table, index) else {
        return;
    };
    if index.primary || index.unique {
        let plain = Index {
            name: index.name.clone(),
            primary: false,
            unique: false,
            ignore_nulls: index.ignore_nulls,
            columns: index.columns.clone(),
        };
        if target.create_index(table, &plain).is_ok() {
            let what = if index.primary { "primary key" } else { "unique index" };
            warnings.push(format!(
                "{table}.{}: created without {what} because of duplicate or empty values ({error})",
                index.name
            ));
            return;
        }
    }
    warnings.push(format!("{table}.{}: index not created ({error})", index.name));
}

/// The incident program expects the index "Id" on STOERUNG.ID.
pub fn incident_index(table: &Table, indexes: &[Index]) -> Option<Index> {
    let column = table.columns.iter().find(|c| c.name.eq_ignore_ascii_case("ID"))?;
    let missing = table.name.eq_ignore_ascii_case("STOERUNG")
        && !indexes.iter().any(|index| index.name.eq_ignore_ascii_case("Id"));
    missing.then(|| Index {
        name: "Id".into(),
        primary: false,
        unique: false,
        ignore_nulls: false,
        columns: vec![(column.name.clone(), false)],
    })
}

/// What to set on a table and its fields once the rows are in, so that a rule or "Required" never costs a row.
fn settings(table: &Table) -> Vec<(Option<String>, Property)> {
    let mut settings: Vec<(Option<String>, Property)> = table.properties.iter().map(|p| (None, p.clone())).collect();
    for column in &table.columns {
        let (kind, _) = field_type(column.kind, column.length, column.precision, column.scale);
        let text = matches!(kind, FieldType::Text(_) | FieldType::Memo);
        // Fields are created accepting empty text so that no row is refused; Access' own default is not to
        let allows = column
            .properties
            .iter()
            .any(|p| p.name == "AllowZeroLength" && p.value == PropertyValue::Boolean(true));
        if text && !allows {
            let off = Property {
                name: "AllowZeroLength".into(),
                value: PropertyValue::Boolean(false),
            };
            settings.push((Some(column.name.clone()), off));
        }
        let own = column.properties.iter().filter(|p| p.name != "AllowZeroLength");
        settings.extend(own.map(|p| (Some(column.name.clone()), p.clone())));
    }
    settings
}

/// A connect string as it may go into a log.
fn without_password(connect: &str) -> String {
    let secret = |part: &&str| {
        let key = part.split('=').next().unwrap_or_default().trim();
        key.eq_ignore_ascii_case("PWD") || key.eq_ignore_ascii_case("Password")
    };
    let kept: Vec<&str> = connect.split(';').filter(|part| !secret(part)).collect();
    kept.join(";")
}

/// Creating an ODBC link contacts the server, and without a working data source the driver asks in a dialog.
/// So those are only named.
pub(crate) fn link_again(target: &mut dyn Target, link: &LinkedTable, report: &mut Report) {
    let problem = if link.connect.to_ascii_uppercase().starts_with("ODBC;") {
        format!(
            "ODBC table {} ({}) is not linked again, that could open a dialog: link it in Access with {}",
            link.name,
            link.source,
            without_password(&link.connect)
        )
    } else if let Err(error) = target.link_table(link) {
        format!(
            "linked table {} not linked to {} in {} ({error})",
            link.name, link.source, link.location
        )
    } else {
        return;
    };
    report.unlinked = true;
    report.warnings.push(problem);
}

/// The warning about linked tables whose entry names no source.
pub(crate) fn unlinked(mut names: Vec<String>, links: &[LinkedTable]) -> Option<String> {
    names.retain(|name| !links.iter().any(|link| link.name == *name));
    names.sort();
    (!names.is_empty()).then(|| format!("linked tables not carried over: {}", names.join(", ")))
}

/// `incident` adds the index the incident program expects. `progress` is called with the number of finished tables, the total and the next name.
pub fn rebuild(
    database: &mut Database,
    target: &mut dyn Target,
    incident: bool,
    mut progress: impl FnMut(usize, usize, &str),
) -> Report {
    let mut report = Report::default();
    let names = database.table_names();
    let mut indexes = Vec::new();
    let mut properties = Vec::new();
    let mut created = HashSet::new();
    for (done, name) in names.iter().enumerate() {
        progress(done, names.len(), name);
        let table = match database.table(name) {
            Ok(table) => table,
            Err(error) => {
                report.tables.push(TableResult {
                    name: name.clone(),
                    error: Some(error.message),
                    ..TableResult::default()
                });
                continue;
            }
        };
        let result = copy_table(database, &table, target, &mut report);
        if result.error.is_none() {
            created.insert(name.to_lowercase());
            let mut own = Database::indexes(&table);
            own.extend(incident_index(&table, &own).filter(|_| incident));
            indexes.push((name.clone(), own));
            properties.push((name.clone(), settings(&table)));
        }
        report.tables.push(result);
    }
    // Indexes after the rows, so a duplicate value costs the key and not the row
    for (table, own) in &indexes {
        for index in own {
            create_index(target, table, index, &mut report.warnings);
        }
    }
    for relation in database.relations() {
        let known = [&relation.table, &relation.foreign_table]
            .iter()
            .all(|table| created.contains(&table.to_lowercase()));
        if !known || relation.fields.is_empty() {
            continue;
        }
        if let Err(error) = target.create_relation(&relation) {
            report
                .warnings
                .push(format!("relationship {} not created ({error})", relation.name));
        }
    }
    for query in database.queries() {
        if let Err(error) = target.create_query(&query) {
            report
                .warnings
                .push(format!("query {} not created ({error})", query.name));
        }
    }
    for (table, own) in &properties {
        for (field, property) in own {
            if let Err(error) = target.set_property(table, field.as_deref(), property) {
                let of = field
                    .as_ref()
                    .map_or_else(|| table.clone(), |field| format!("{table}.{field}"));
                report
                    .warnings
                    .push(format!("{of}: {} not set ({error})", property.name));
            }
        }
    }
    let links = database.linked_tables();
    let all = linked_tables(database);
    for link in &links {
        link_again(target, link, &mut report);
    }
    let nameless = unlinked(all, &links);
    report.unlinked |= nameless.is_some();
    report.warnings.extend(nameless);
    if let (Some(lost), _) = check_objects(database) {
        let gone: Vec<String> = [
            (lost.forms, "forms"),
            (lost.reports, "reports"),
            (lost.macros, "macros"),
            (lost.modules, "VBA modules"),
        ]
        .iter()
        .filter(|(count, _)| *count > 0)
        .map(|(count, what)| format!("{count} {what}"))
        .collect();
        if !gone.is_empty() {
            report.warnings.push(format!("not carried over: {}", gone.join(", ")));
        }
    }
    report
}
