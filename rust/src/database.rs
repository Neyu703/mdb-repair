//! The only module that knows the reading library (jetdb, MIT OR Apache-2.0). Everything else works on the
//! types below, so the library can be replaced or forked without touching the checks.

use std::io::Cursor;

use jetdb::format::CATALOG_PAGE;
use jetdb::{
    calculated_column_types, encoding::decode_text, entry_properties, find_row, index_flags, index_type, query_to_sql,
    read_catalog, read_complex_column, read_queries_in, read_relationships_in, read_table_def, read_table_rows,
    CatalogEntry, ColumnType, ComplexColumn, ComplexKind, ComplexValues, FileError, IndexColumnOrder, ObjectType,
    PageReader, RowPosition, TableDef, TableRows, Value,
};
use serde_json::json;

use crate::text::base64;

/// SYSTEM bits of MSysObjects.Flags.
const SYSTEM_FLAGS: u32 = 0x8000_0002;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Boolean,
    Byte,
    Integer,
    Long,
    BigInt,
    Money,
    Numeric,
    Float,
    Double,
    DateTime,
    DateTimeExtended,
    Binary,
    Guid,
    Text,
    Memo,
    Ole,
    Complex,
    Other,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Cell {
    Null,
    Bool(bool),
    Integer(i64),
    Float(f32),
    Double(f64),
    /// Days since 30.12.1899.
    DateTime(f64),
    /// Also money, decimals and GUIDs, which stay strings so no digit is lost.
    Text(String),
    Binary(Vec<u8>),
}

/// Properties of a field that a new database keeps: what limits or describes values and how a form offers them.
const FIELD_PROPERTIES: [&str; 17] = [
    "AllowZeroLength",
    "Required",
    "DefaultValue",
    "ValidationRule",
    "ValidationText",
    "Caption",
    "Description",
    "Format",
    "InputMask",
    "DecimalPlaces",
    "DisplayControl",
    "RowSourceType",
    "RowSource",
    "BoundColumn",
    "ColumnCount",
    "ColumnWidths",
    "LimitToList",
];
const TABLE_PROPERTIES: [&str; 3] = ["ValidationRule", "ValidationText", "Description"];

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum PropertyValue {
    Boolean(bool),
    Byte(u8),
    Integer(i16),
    Long(i32),
    Text(String),
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Property {
    pub name: String,
    pub value: PropertyValue,
}

/// A table whose rows live in another file or on a server.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct LinkedTable {
    pub name: String,
    /// As `TableDef.Connect` in DAO wants it.
    pub connect: String,
    /// The table's name at the source.
    pub source: String,
    /// The file or server database it comes from, without any password.
    pub location: String,
}

pub struct Column {
    pub name: String,
    pub kind: Kind,
    /// Bytes, as stored.
    pub size: u16,
    /// As Access shows it: characters for text, bytes otherwise.
    pub length: u16,
    pub auto_number: bool,
    /// Digits and decimal places of a Numeric column.
    pub precision: u8,
    pub scale: u8,
    pub properties: Vec<Property>,
}

pub struct Index {
    pub name: String,
    pub primary: bool,
    pub unique: bool,
    pub ignore_nulls: bool,
    /// Column name and whether it sorts descending.
    pub columns: Vec<(String, bool)>,
}

pub struct Relation {
    pub name: String,
    /// The referenced table and the one that holds the foreign key.
    pub table: String,
    pub foreign_table: String,
    /// The same bits as `Relation.Attributes` in DAO.
    pub attributes: u32,
    /// Column of `table` and the column of `foreign_table` that points to it.
    pub fields: Vec<(String, String)>,
}

pub struct Query {
    pub name: String,
    pub sql: String,
}

pub struct Table {
    pub name: String,
    pub columns: Vec<Column>,
    /// Row count stored in the table header.
    pub header_rows: u32,
    pub properties: Vec<Property>,
    definition: TableDef,
    /// For each shown column its index in the definition.
    order: Vec<usize>,
    /// Same order as `order`; set for attachment and multi-value columns.
    complex: Vec<Option<ComplexColumn>>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ErrorKind {
    PageMissing,
    OutOfRange,
    PageType,
    Definition,
    Version,
    Password,
    Encryption,
    Unknown,
}

#[derive(Clone, Debug)]
pub struct ReadError {
    pub kind: ErrorKind,
    pub message: String,
}

impl From<FileError> for ReadError {
    fn from(error: FileError) -> Self {
        let kind = match error {
            FileError::PageOutOfRange { .. } => ErrorKind::PageMissing,
            FileError::Io(_) | FileError::FileTooSmall { .. } => ErrorKind::OutOfRange,
            FileError::InvalidRow { .. } => ErrorKind::PageType,
            FileError::InvalidUsageMap { .. } | FileError::InvalidTableDef { .. } => ErrorKind::Definition,
            FileError::Format(_) => ErrorKind::Version,
            FileError::PasswordRequired | FileError::InvalidPassword => ErrorKind::Password,
            FileError::UnsupportedEncryption { .. } => ErrorKind::Encryption,
            _ => ErrorKind::Unknown,
        };
        Self {
            kind,
            message: error.to_string(),
        }
    }
}

/// Whether the null mask at the end of a row says it stores a value for the column with this number.
pub(crate) fn is_stored(row: &[u8], count_size: usize, number: usize) -> bool {
    let columns = row
        .iter()
        .take(count_size)
        .rev()
        .fold(0usize, |sum, byte| sum * 256 + usize::from(*byte));
    let mask = row
        .len()
        .checked_sub(columns.div_ceil(8))
        .map_or(&[][..], |start| &row[start..]);
    mask.get(number / 8).is_some_and(|byte| byte & (1 << (number % 8)) != 0)
}

pub(crate) fn plain(cell: Cell) -> serde_json::Value {
    match cell {
        Cell::Null => serde_json::Value::Null,
        Cell::Bool(v) => v.into(),
        Cell::Integer(v) => v.into(),
        Cell::Float(v) => v.into(),
        Cell::Double(v) | Cell::DateTime(v) => v.into(),
        Cell::Text(v) => v.into(),
        Cell::Binary(v) => base64(&v).into(),
    }
}

/// Attachments and multiple values as JSON text, the content of files in Base64. Values that cannot be read
/// leave the number that stands for them.
pub(crate) fn complex_cell(values: Result<ComplexValues, FileError>, number: i32) -> Cell {
    let of = |value: &Value| plain(cell(value.clone()));
    let items: Vec<serde_json::Value> = match values {
        Ok(ComplexValues::MultiValue(values)) => values.iter().map(of).collect(),
        Ok(ComplexValues::Attachment(files)) => files
            .iter()
            .map(|file| json!({ "name": of(&file.name), "type": of(&file.file_type), "data": of(&file.data) }))
            .collect(),
        _ => return Cell::Integer(number.into()),
    };
    Cell::Text(serde_json::Value::from(items).to_string())
}

pub struct Database {
    reader: PageReader,
    catalog: Vec<CatalogEntry>,
    /// Access 2007 or newer format (.accdb).
    pub ace: bool,
}

pub(crate) fn kind(column: ColumnType) -> Kind {
    match column {
        ColumnType::Boolean => Kind::Boolean,
        ColumnType::Byte => Kind::Byte,
        ColumnType::Money => Kind::Money,
        ColumnType::Numeric => Kind::Numeric,
        ColumnType::Float => Kind::Float,
        ColumnType::Double => Kind::Double,
        ColumnType::DateTimeExtended => Kind::DateTimeExtended,
        ColumnType::Binary => Kind::Binary,
        ColumnType::Guid => Kind::Guid,
        ColumnType::Int => Kind::Integer,
        ColumnType::Long => Kind::Long,
        ColumnType::BigInt => Kind::BigInt,
        ColumnType::Timestamp => Kind::DateTime,
        ColumnType::Text => Kind::Text,
        ColumnType::Memo => Kind::Memo,
        ColumnType::Ole => Kind::Ole,
        ColumnType::ComplexType => Kind::Complex,
        _ => Kind::Other,
    }
}

pub(crate) fn property(name: &str, value: &Value) -> Option<Property> {
    let value = match value {
        Value::Bool(v) => PropertyValue::Boolean(*v),
        Value::Byte(v) => PropertyValue::Byte(*v),
        Value::Int(v) => PropertyValue::Integer(*v),
        Value::Long(v) => PropertyValue::Long(*v),
        // An empty text is no setting
        Value::Text(v) if !v.is_empty() => PropertyValue::Text(v.clone()),
        _ => return None,
    };
    Some(Property {
        name: name.to_owned(),
        value,
    })
}

/// A link to another Access file keeps the path apart from the rest of the connect string; an ODBC link holds
/// everything in it. `None` when the entry names no source.
pub(crate) fn linked_table(name: &str, connect: &str, path: &str, source: &str, odbc: bool) -> Option<LinkedTable> {
    let (connect, location) = if odbc {
        if connect.is_empty() {
            return None;
        }
        let prefix = if connect.to_ascii_uppercase().starts_with("ODBC;") {
            ""
        } else {
            "ODBC;"
        };
        (format!("{prefix}{connect}"), "an ODBC source".to_owned())
    } else {
        if path.is_empty() {
            return None;
        }
        (format!("{connect};DATABASE={path}"), path.to_owned())
    };
    Some(LinkedTable {
        name: name.to_owned(),
        connect,
        source: if source.is_empty() { name } else { source }.to_owned(),
        location,
    })
}

/// The source of each link, from the columns of its row in MSysObjects.
fn links_in(definition: &TableDef, rows: &[Vec<Value>], links: &[(String, bool)]) -> Vec<LinkedTable> {
    let column = |wanted: &str| definition.columns.iter().position(|c| c.name == wanted);
    let columns = ["Name", "Connect", "Database", "ForeignName"].map(column);
    links
        .iter()
        .filter_map(|(name, odbc)| {
            let text = |row: &[Value], index: Option<usize>| match index.and_then(|i| row.get(i)) {
                Some(Value::Text(v)) => v.clone(),
                _ => String::new(),
            };
            let row = rows.iter().find(|row| text(row, columns[0]) == *name)?;
            linked_table(
                name,
                &text(row, columns[1]),
                &text(row, columns[2]),
                &text(row, columns[3]),
                *odbc,
            )
        })
        .collect()
}

pub(crate) fn cell(value: Value) -> Cell {
    match value {
        Value::Bool(v) => Cell::Bool(v),
        Value::Byte(v) => Cell::Integer(v.into()),
        Value::Int(v) => Cell::Integer(v.into()),
        Value::Long(v) => Cell::Integer(v.into()),
        Value::BigInt(v) => Cell::Integer(v),
        Value::Float(v) => Cell::Float(v),
        Value::Double(v) => Cell::Double(v),
        Value::Timestamp(v) => Cell::DateTime(v),
        Value::Binary(v) => Cell::Binary(v),
        Value::Text(v) | Value::Money(v) | Value::Numeric(v) | Value::Guid(v) | Value::DateTimeExtended(v) => {
            Cell::Text(v)
        }
        _ => Cell::Null,
    }
}

impl Database {
    /// Fails when the file is no readable Access database.
    pub fn open(bytes: Vec<u8>, password: Option<&str>) -> Result<Self, ReadError> {
        // Byte 0x14 of the header is the engine version; 2 is the first ACE one
        let ace = bytes.get(0x14).is_some_and(|version| *version >= 2);
        let mut reader = PageReader::open_reader_with_password(Cursor::new(bytes), password)?;
        let catalog = read_catalog(&mut reader)?;
        if catalog.is_empty() {
            return Err(ReadError {
                kind: ErrorKind::Definition,
                message: "the object catalog is empty".into(),
            });
        }
        Ok(Self { reader, catalog, ace })
    }

    fn tables(&self) -> impl Iterator<Item = &CatalogEntry> {
        self.catalog
            .iter()
            .filter(|entry| entry.object_type == ObjectType::Table)
    }

    /// The tables of the user, in catalog order.
    pub fn table_names(&self) -> Vec<String> {
        self.tables()
            .filter(|entry| entry.flags & SYSTEM_FLAGS == 0)
            .map(|entry| entry.name.clone())
            .collect()
    }

    pub fn has_table(&self, name: &str) -> bool {
        self.tables().any(|entry| entry.name == name)
    }

    pub fn table(&mut self, name: &str) -> Result<Table, ReadError> {
        let page = self
            .tables()
            .find(|entry| entry.name == name)
            .map(|entry| entry.table_page)
            .ok_or_else(|| ReadError {
                kind: ErrorKind::Definition,
                message: format!("table not found: {name}"),
            })?;
        let definition = read_table_def(&mut self.reader, name, page)?;
        let mut properties = Vec::new();
        let mut of_columns = Vec::new();
        // Properties that cannot be read leave the table without them
        let encoding = self.reader.text_encoding();
        let entry = self.tables().find(|entry| entry.name == name);
        if let Some(Ok(found)) = entry.map(|entry| entry_properties(entry, encoding)) {
            for map in found.maps {
                let keep: &[&str] = if map.name.is_empty() {
                    &TABLE_PROPERTIES
                } else {
                    &FIELD_PROPERTIES
                };
                let kept: Vec<Property> = map
                    .properties
                    .iter()
                    .filter(|p| keep.contains(&p.name.as_str()))
                    .filter_map(|p| property(&p.name, &p.value))
                    .collect();
                if map.name.is_empty() {
                    properties.extend(kept);
                } else {
                    of_columns.push((map.name, kept));
                }
            }
        }
        // The order Access shows, without the columns it keeps to itself (every column of a system table is one)
        let mut order: Vec<usize> = (0..definition.columns.len())
            .filter(|&i| !definition.columns[i].is_hidden())
            .collect();
        if order.is_empty() {
            order = (0..definition.columns.len()).collect();
        }
        order.sort_by_key(|&i| definition.columns[i].display_index);
        let mut columns = Vec::with_capacity(order.len());
        let mut complex = Vec::with_capacity(order.len());
        let mut shown = Vec::with_capacity(order.len());
        for &index in &order {
            let c = &definition.columns[index];
            // A complex column whose hidden tables are damaged keeps its number as the value
            let values = read_complex_column(&mut self.reader, &self.catalog, &definition, c).unwrap_or(None);
            // The history of a memo column is bookkeeping, the memo itself is a column of its own
            if values.as_ref().is_some_and(|v| v.kind() == ComplexKind::VersionHistory) {
                continue;
            }
            columns.push(Column {
                name: c.name.clone(),
                kind: kind(c.col_type),
                size: c.col_size,
                length: definition.shown_size(c),
                auto_number: c.is_auto_number(),
                precision: c.precision,
                scale: c.scale,
                properties: of_columns
                    .iter()
                    .filter(|(column, _)| *column == c.name)
                    .flat_map(|(_, own)| own.clone())
                    .collect(),
            });
            shown.push(index);
            complex.push(values);
        }
        Ok(Table {
            name: name.to_owned(),
            columns,
            header_rows: definition.num_rows,
            properties,
            definition,
            order: shown,
            complex,
        })
    }

    /// The indexes of a table without those that only belong to a relationship, which creates them itself.
    pub fn indexes(table: &Table) -> Vec<Index> {
        table
            .definition
            .indexes
            .iter()
            .filter(|index| index.index_type != index_type::FOREIGN_KEY)
            .map(|index| Index {
                name: index.name.clone(),
                primary: index.index_type == index_type::PRIMARY,
                unique: index.flags & index_flags::UNIQUE != 0,
                ignore_nulls: index.flags & index_flags::IGNORE_NULLS != 0,
                columns: index
                    .columns
                    .iter()
                    .filter_map(|key| {
                        let column = table.definition.columns.iter().find(|c| c.col_num == key.col_num)?;
                        let descending = matches!(key.order, IndexColumnOrder::Descending);
                        Some((column.name.clone(), descending))
                    })
                    .collect(),
            })
            .collect()
    }

    /// The links to tables elsewhere. Empty when the object catalog's rows cannot be read.
    pub fn linked_tables(&mut self) -> Vec<LinkedTable> {
        let links: Vec<(String, bool)> = self
            .catalog
            .iter()
            .filter(|e| matches!(e.object_type, ObjectType::LinkedTable | ObjectType::LinkedOdbcTable))
            .map(|e| (e.name.clone(), e.object_type == ObjectType::LinkedOdbcTable))
            .collect();
        if links.is_empty() {
            return Vec::new();
        }
        let rows = read_table_def(&mut self.reader, "MSysObjects", CATALOG_PAGE).and_then(|definition| {
            let result = read_table_rows(&mut self.reader, &definition)?;
            Ok(links_in(&definition, &result.rows, &links))
        });
        rows.unwrap_or_default()
    }

    /// Empty when the system table that holds them cannot be read.
    pub fn relations(&mut self) -> Vec<Relation> {
        read_relationships_in(&mut self.reader, &self.catalog)
            .unwrap_or_default()
            .into_iter()
            .map(|r| Relation {
                name: r.name,
                table: r.to_table,
                foreign_table: r.from_table,
                attributes: r.flags,
                fields: r.columns.into_iter().map(|c| (c.to_column, c.from_column)).collect(),
            })
            .collect()
    }

    /// The saved queries of the user. Empty when they cannot be read.
    pub fn queries(&mut self) -> Vec<Query> {
        read_queries_in(&mut self.reader, &self.catalog)
            .unwrap_or_default()
            .iter()
            .filter(|query| !query.name.starts_with('~'))
            .map(|query| Query {
                name: query.name.clone(),
                sql: query_to_sql(query),
            })
            .collect()
    }

    /// Hands every readable row to `visit`, together with the indexes of the columns whose value is there but
    /// cannot be read. Returns the first page error, if any; the pages after it are still read.
    /// `visit` returns false to stop.
    pub fn for_each_row(
        &mut self,
        table: &Table,
        mut visit: impl FnMut(Vec<Cell>, &[usize]) -> bool,
    ) -> Option<ReadError> {
        let definition = &table.definition;
        let calculated = calculated_column_types(&mut self.reader, definition);
        let mut rows = TableRows::new(definition, &calculated);
        let mut first_error = None;
        loop {
            match rows.next_row(&mut self.reader) {
                Ok(None) => return first_error,
                Ok(Some(mut row)) => {
                    let lost = self.repair_values(table, row.position, &mut row.values);
                    let cells = table
                        .order
                        .iter()
                        .zip(&table.complex)
                        .map(|(&index, complex)| {
                            let value = std::mem::replace(&mut row.values[index], Value::Null);
                            match (complex, value) {
                                (Some(complex), Value::Long(number)) => {
                                    complex_cell(complex.values(&mut self.reader, number), number)
                                }
                                (_, value) => cell(value),
                            }
                        })
                        .collect();
                    if !visit(cells, &lost) {
                        return first_error;
                    }
                }
                Err(error) => {
                    first_error.get_or_insert_with(|| error.into());
                    let next = RowPosition {
                        page: rows.position().page + 1,
                        row: 0,
                    };
                    rows = TableRows::new(definition, &calculated).starting_at(next);
                }
            }
        }
    }

    /// The reader turns a value it cannot decode into NULL; the row's null mask tells the two apart. Fixed-length
    /// text, which the reader does not decode, is filled in here. Returns the shown columns whose value is lost.
    fn repair_values(&mut self, table: &Table, position: RowPosition, values: &mut [Value]) -> Vec<usize> {
        let definition = &table.definition;
        let suspects: Vec<(usize, usize)> = table
            .order
            .iter()
            .enumerate()
            .filter(|&(_, &index)| {
                let column = &definition.columns[index];
                // A calculated field may cache "no result" for a number, so only its long and text values count
                let checked = !column.is_calculated
                    || matches!(column.col_type, ColumnType::Text | ColumnType::Memo | ColumnType::Ole);
                matches!(values[index], Value::Null) && column.col_type != ColumnType::Boolean && checked
            })
            .map(|(shown, &index)| (shown, index))
            .collect();
        if suspects.is_empty() {
            return Vec::new();
        }
        // A row that was just read is there; an empty one stores nothing
        let row = self.row_bytes(definition, position).unwrap_or_default();
        let encoding = self.reader.text_encoding();
        let count_size = if self.reader.header().version.is_jet3() { 1 } else { 2 };
        let mut lost = Vec::new();
        for (shown, index) in suspects {
            let column = &definition.columns[index];
            if !is_stored(&row, count_size, usize::from(column.col_num)) {
                continue;
            }
            let start = count_size + usize::from(column.fixed_offset);
            let fixed = (column.is_fixed && column.col_type == ColumnType::Text)
                .then(|| row.get(start..start + usize::from(column.col_size)))
                .flatten()
                .and_then(|bytes| decode_text(bytes, encoding).ok());
            match fixed {
                Some(text) => values[index] = Value::Text(text),
                None => lost.push(shown),
            }
        }
        lost
    }

    fn row_bytes(&mut self, definition: &TableDef, position: RowPosition) -> Option<Vec<u8>> {
        let page = *definition.data_pages.get(position.page as usize)?;
        let data = self.reader.read_page_copy(page).ok()?;
        let (start, size) = find_row(self.reader.format(), &data, page, position.row).ok()?;
        data.get(start..start + size).map(<[u8]>::to_vec)
    }
}
