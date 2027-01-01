//! Writes the new database through DAO, the Access engine's own interface.

use mdb_core::database::{Index, LinkedTable, Property, PropertyValue, Query, Relation};
use mdb_core::rebuild::{Field, FieldType, Target, Value};

use crate::object::{Object, Var};

/// Rows between two commits; Jet limits the locks of one transaction.
const BATCH: usize = 1000;

const LANGUAGE_GENERAL: &str = ";LANGID=0x0409;CP=1252;COUNTRY=0";
const VERSION_JET4: i32 = 64;
const VERSION_ACE: i32 = 128;
const OPEN_TABLE: i32 = 1;
const AUTO_INCREMENT: i32 = 16;
const DESCENDING: i32 = 1;
/// Properties DAO knows on every field or table; the others have to be created first.
const BUILT_IN: [&str; 5] = [
    "AllowZeroLength",
    "Required",
    "DefaultValue",
    "ValidationRule",
    "ValidationText",
];

/// `DataTypeEnum` of DAO and the value of a property.
fn typed<O>(value: &PropertyValue) -> (i32, Var<O>) {
    match value {
        PropertyValue::Boolean(v) => (1, Var::Bool(*v)),
        PropertyValue::Byte(v) => (2, Var::I4((*v).into())),
        PropertyValue::Integer(v) => (3, Var::I4((*v).into())),
        PropertyValue::Long(v) => (4, Var::I4(*v)),
        // A memo holds any length, which row sources and rules can have
        PropertyValue::Text(v) => (if v.len() > 255 { 12 } else { 10 }, str(v)),
    }
}

fn str<O>(text: &str) -> Var<O> {
    Var::Str(text.to_owned())
}

/// `DataTypeEnum` of DAO and the size `CreateField` wants.
pub(crate) fn data_type(kind: FieldType) -> (i32, Option<i32>) {
    match kind {
        FieldType::Boolean => (1, None),
        FieldType::Byte => (2, None),
        FieldType::Integer => (3, None),
        FieldType::Long => (4, None),
        FieldType::Currency => (5, None),
        FieldType::Single => (6, None),
        FieldType::Double => (7, None),
        FieldType::Date => (8, None),
        FieldType::Binary(size) => (9, Some(size.into())),
        FieldType::Text(size) => (10, Some(size.into())),
        FieldType::LongBinary => (11, None),
        FieldType::Memo => (12, None),
        FieldType::Guid => (15, None),
    }
}

/// `None` leaves the field as it is, which is NULL.
pub(crate) fn variant<O>(value: &Value) -> Option<Var<O>> {
    Some(match value {
        Value::Null => return None,
        Value::Boolean(v) => Var::Bool(*v),
        Value::Integer(v) => Var::I4(*v),
        Value::Single(v) => Var::R4(*v),
        Value::Double(v) => Var::R8(*v),
        Value::Date(v) => Var::Date(*v),
        Value::Currency(v) => Var::Cy(*v),
        Value::Text(v) => Var::Str(v.clone()),
        Value::Binary(v) => Var::Bytes(v.clone()),
        // The form DAO takes for a GUID
        Value::Guid(v) => Var::Str(format!("{{guid {v}}}")),
    })
}

struct Rows<O> {
    recordset: O,
    fields: Vec<O>,
    pending: usize,
}

fn connect(password: Option<&str>) -> String {
    password.map_or_else(String::new, |password| format!(";pwd={password}"))
}

/// "Compact and repair" of Access: `target`, which must not exist, gets everything the engine can read.
pub fn compact<O: Object>(engine: &O, source: &str, target: &str, password: Option<&str>) -> Result<(), String> {
    let mut args = vec![str(source), str(target)];
    if password.is_some() {
        // Collation and options stay as they are; the fifth argument opens the source
        args.extend([Var::Missing, Var::Missing, str(&connect(password))]);
    }
    engine.call("CompactDatabase", &args).map(drop)
}

pub struct Dao<O> {
    workspace: O,
    database: O,
    rows: Option<Rows<O>>,
}

impl<O: Object> Dao<O> {
    /// `path` must not exist yet. `ace` chooses .accdb, which needs `DAO.DBEngine.120`.
    pub fn create(engine: &O, path: &str, ace: bool) -> Result<Self, String> {
        let version = if ace { VERSION_ACE } else { VERSION_JET4 };
        let database = engine.make("CreateDatabase", &[str(path), str(LANGUAGE_GENERAL), Var::I4(version)])?;
        let workspace = engine.object("Workspaces", &[Var::I4(0)])?;
        Ok(Self {
            workspace,
            database,
            rows: None,
        })
    }

    /// Opens an existing file exclusively, to finish what compacting does not do.
    pub fn open(engine: &O, path: &str, password: Option<&str>) -> Result<Self, String> {
        let args = [str(path), Var::Bool(true), Var::Bool(false), str(&connect(password))];
        let database = engine.make("OpenDatabase", &args)?;
        let workspace = engine.object("Workspaces", &[Var::I4(0)])?;
        Ok(Self {
            workspace,
            database,
            rows: None,
        })
    }

    /// Finishes the file, with the password of the original if there was one.
    pub fn close(self, password: Option<&str>) -> Result<(), String> {
        let protected = match password {
            Some(password) => self
                .database
                .call("NewPassword", &[str(""), str(password)])
                .map(drop)
                .map_err(|error| format!("the password could not be set: {error}")),
            None => Ok(()),
        };
        self.database.call("Close", &[])?;
        protected
    }

    fn append(collection_of: &O, collection: &str, item: O) -> Result<(), String> {
        collection_of
            .object(collection, &[])?
            .call("Append", &[Var::Object(item)])
            .map(drop)
    }

    fn table(&self, name: &str) -> Result<O, String> {
        self.database.object("TableDefs", &[])?.object("Item", &[str(name)])
    }
}

impl<O: Object> Target for Dao<O> {
    fn create_table(&mut self, name: &str, fields: &[Field]) -> Result<(), String> {
        let table = self.database.make("CreateTableDef", &[str(name)])?;
        for field in fields {
            let (kind, size) = data_type(field.kind);
            let mut args = vec![str(&field.name), Var::I4(kind)];
            args.extend(size.map(Var::I4));
            let created = table.make("CreateField", &args)?;
            if field.auto_number {
                created.put("Attributes", Var::I4(AUTO_INCREMENT))?;
            }
            // Off by default in DAO, and then empty strings are refused
            if matches!(field.kind, FieldType::Text(_) | FieldType::Memo) {
                created.put("AllowZeroLength", Var::Bool(true))?;
            }
            Self::append(&table, "Fields", created)?;
        }
        Self::append(&self.database, "TableDefs", table)?;
        let recordset = self.database.make("OpenRecordset", &[str(name), Var::I4(OPEN_TABLE)])?;
        let collection = recordset.object("Fields", &[])?;
        // A field object always stands for the current record, so each is fetched only once
        let columns = (0..fields.len())
            .map(|index| collection.object("Item", &[Var::I4(index as i32)]))
            .collect::<Result<_, _>>()?;
        self.workspace.call("BeginTrans", &[])?;
        self.rows = Some(Rows {
            recordset,
            fields: columns,
            pending: 0,
        });
        Ok(())
    }

    fn add_row(&mut self, values: &[Value]) -> Result<(), String> {
        let rows = self.rows.as_mut().ok_or("no table open")?;
        rows.recordset.call("AddNew", &[])?;
        let written = values
            .iter()
            .zip(&rows.fields)
            .try_for_each(|(value, field)| match variant(value) {
                Some(value) => field.put("Value", value),
                None => Ok(()),
            })
            .and_then(|()| rows.recordset.call("Update", &[]).map(drop));
        if let Err(error) = written {
            // Fails only if there is nothing to cancel
            let _ = rows.recordset.call("CancelUpdate", &[]);
            return Err(error);
        }
        rows.pending += 1;
        if rows.pending == BATCH {
            rows.pending = 0;
            self.workspace.call("CommitTrans", &[])?;
            self.workspace.call("BeginTrans", &[])?;
        }
        Ok(())
    }

    fn finish_table(&mut self) -> Result<(), String> {
        let rows = self.rows.take().ok_or("no table open")?;
        rows.recordset.call("Close", &[])?;
        self.workspace.call("CommitTrans", &[]).map(drop)
    }

    fn create_index(&mut self, table: &str, index: &Index) -> Result<(), String> {
        let table = self.table(table)?;
        let created = table.make("CreateIndex", &[str(&index.name)])?;
        created.put("Primary", Var::Bool(index.primary))?;
        created.put("Unique", Var::Bool(index.unique))?;
        created.put("IgnoreNulls", Var::Bool(index.ignore_nulls))?;
        for (column, descending) in &index.columns {
            let field = created.make("CreateField", &[str(column)])?;
            if *descending {
                field.put("Attributes", Var::I4(DESCENDING))?;
            }
            Self::append(&created, "Fields", field)?;
        }
        Self::append(&table, "Indexes", created)
    }

    fn create_relation(&mut self, relation: &Relation) -> Result<(), String> {
        let args = [
            str(&relation.name),
            str(&relation.table),
            str(&relation.foreign_table),
            Var::I4(relation.attributes as i32),
        ];
        let created = self.database.make("CreateRelation", &args)?;
        for (column, foreign) in &relation.fields {
            let field = created.make("CreateField", &[str(column)])?;
            field.put("ForeignName", str(foreign))?;
            Self::append(&created, "Fields", field)?;
        }
        Self::append(&self.database, "Relations", created)
    }

    fn create_query(&mut self, query: &Query) -> Result<(), String> {
        self.database
            .call("CreateQueryDef", &[str(&query.name), str(&query.sql)])
            .map(drop)
    }

    fn set_property(&mut self, table: &str, field: Option<&str>, property: &Property) -> Result<(), String> {
        let mut object = self.table(table)?;
        if let Some(field) = field {
            object = object.object("Fields", &[])?.object("Item", &[str(field)])?;
        }
        let (kind, value) = typed(&property.value);
        if BUILT_IN.contains(&property.name.as_str()) {
            return object.put(&property.name, value);
        }
        let created = object.make("CreateProperty", &[str(&property.name), Var::I4(kind), value])?;
        if let Err(error) = Self::append(&object, "Properties", created) {
            // The engine may have created it already
            let existing = object.object("Properties", &[])?.object("Item", &[str(&property.name)]);
            return existing
                .and_then(|existing| existing.put("Value", typed(&property.value).1))
                .map_err(|_| error);
        }
        Ok(())
    }

    fn link_table(&mut self, link: &LinkedTable) -> Result<(), String> {
        let table = self.database.make("CreateTableDef", &[str(&link.name)])?;
        table.put("Connect", str(&link.connect))?;
        table.put("SourceTableName", str(&link.source))?;
        Self::append(&self.database, "TableDefs", table)
    }
}
