use std::cell::RefCell;
use std::fs;
use std::path::PathBuf;
use std::rc::Rc;

use mdb_core::database::{Database, Index, Property, PropertyValue};
use mdb_core::rebuild::{rebuild, Field, FieldType, Report, TableResult, Target, Value};
use mdb_rebuild::app::{exit_code, options, summary, target_path, Options};
use mdb_rebuild::dao::Dao;
use mdb_rebuild::object::{Object, Var};

/// Writes down every call; `refuse` names the calls that fail.
#[derive(Clone)]
struct Fake {
    path: String,
    log: Rc<RefCell<Vec<String>>>,
    refuse: &'static str,
}

impl Fake {
    fn new(refuse: &'static str) -> Self {
        Self {
            path: "engine".into(),
            log: Rc::default(),
            refuse,
        }
    }

    fn child(&self, name: &str) -> Var<Self> {
        Var::Object(Self {
            path: name.into(),
            ..self.clone()
        })
    }

    fn note(&self, name: &str, args: &[Var<Self>]) -> Result<(), String> {
        let args: Vec<String> = args.iter().map(show).collect();
        let line = format!("{}.{name}({})", self.path, args.join(", "));
        self.log.borrow_mut().push(line.clone());
        if !self.refuse.is_empty() && line.contains(self.refuse) {
            return Err(format!("refused {name}"));
        }
        Ok(())
    }

    fn calls(&self, needle: &str) -> usize {
        self.log.borrow().iter().filter(|line| line.contains(needle)).count()
    }
}

fn show(value: &Var<Fake>) -> String {
    match value {
        Var::Object(object) => object.path.clone(),
        Var::Str(text) => text.clone(),
        other => format!("{:?}", other.clone().map_none()),
    }
}

trait MapNone {
    fn map_none(self) -> Var<()>;
}

impl MapNone for Var<Fake> {
    fn map_none(self) -> Var<()> {
        match self {
            Var::Empty | Var::Object(_) => Var::Empty,
            Var::Null => Var::Null,
            Var::Bool(v) => Var::Bool(v),
            Var::I4(v) => Var::I4(v),
            Var::R4(v) => Var::R4(v),
            Var::R8(v) => Var::R8(v),
            Var::Date(v) => Var::Date(v),
            Var::Cy(v) => Var::Cy(v),
            Var::Str(v) => Var::Str(v),
            Var::Bytes(v) => Var::Bytes(v),
        }
    }
}

impl Object for Fake {
    fn get(&self, name: &str, args: &[Var<Self>]) -> Result<Var<Self>, String> {
        self.note(name, args)?;
        Ok(self.child(name))
    }

    fn put(&self, name: &str, value: Var<Self>) -> Result<(), String> {
        self.note(name, &[value])
    }

    fn call(&self, name: &str, args: &[Var<Self>]) -> Result<Var<Self>, String> {
        self.note(name, args)?;
        Ok(if name == "NoObject" {
            Var::Empty
        } else {
            self.child(name)
        })
    }
}

fn fixture(name: &str) -> Vec<u8> {
    let own = format!("{}/../tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    let page = format!("{}/../../src/core/__fixtures__/{name}", env!("CARGO_MANIFEST_DIR"));
    fs::read(own).or_else(|_| fs::read(page)).expect(name)
}

fn run(name: &str, refuse: &'static str, password: Option<&str>) -> (Fake, Report, Result<(), String>) {
    let mut database = Database::open(fixture(name), None).expect("open");
    let engine = Fake::new(refuse);
    let mut dao = Dao::create(&engine, "new.mdb", database.ace).expect("create");
    let report = rebuild(&mut database, &mut dao, |_, _, _| {});
    let closed = dao.close(password);
    (engine, report, closed)
}

#[test]
fn drives_the_engine() {
    let (engine, report, closed) = run("sample.mdb", "", Some("secret"));
    assert_eq!(closed, Ok(()));
    assert!(report.tables.iter().all(|t| t.error.is_none() && t.rejected == 0));
    assert_eq!(engine.calls("engine.CreateDatabase(new.mdb"), 1);
    assert_eq!(engine.calls("BeginTrans"), engine.calls("CommitTrans"));
    assert!(engine.calls(".Append(CreateTableDef)") > 0);
    assert!(engine.calls(".Append(CreateIndex)") > 0);
    assert!(engine.calls(".Append(CreateRelation)") > 0);
    assert!(engine.calls("CreateQueryDef(") > 0);
    assert_eq!(engine.calls("NewPassword(, secret)"), 1);
}

#[test]
fn writes_every_value_type() {
    let (engine, _, _) = run("cases.mdb", "", None);
    assert!(engine.calls("Value({guid {11111111-2222-3333-4444-555555555555}})") > 0);
    assert!(engine.calls("Value(Date(") > 0);
    assert!(engine.calls("Value(Bytes([1, 2, 3, 4, 5]))") > 0);
    assert!(engine.calls("Attributes(I4(16))") > 0);
    assert!(engine.calls("AllowZeroLength(Bool(true))") > 0);
    assert_eq!(engine.calls("NewPassword"), 0);
}

#[test]
fn cancels_a_refused_row_and_goes_on() {
    let (engine, report, _) = run("sample.mdb", ".Update(", None);
    assert!(report.tables.iter().all(|t| t.written == 0));
    assert_eq!(engine.calls("CancelUpdate"), engine.calls(".Update("));
}

#[test]
fn reports_a_password_that_cannot_be_set() {
    let (engine, _, closed) = run("sample.mdb", "NewPassword", Some("x"));
    assert!(closed.expect_err("refused").contains("password"));
    assert_eq!(engine.calls("Database.Close("), 1);
}

#[test]
fn commits_in_batches_and_needs_an_open_table() {
    let engine = Fake::new("");
    let mut dao = Dao::create(&engine, "x.accdb", true).expect("create");
    assert!(dao.add_row(&[]).is_err());
    assert!(dao.finish_table().is_err());
    dao.create_table("T", &[]).expect("table");
    for _ in 0..1000 {
        dao.add_row(&[Value::Null]).expect("row");
    }
    dao.finish_table().expect("finish");
    assert_eq!(engine.calls("CommitTrans"), 2);
    assert_eq!(engine.calls("I4(128)"), 1);
    assert!(engine.make("NoObject", &[]).is_err());
}

#[test]
fn reads_the_arguments() {
    let parse = |args: &[&str]| options(args.iter().map(|a| a.to_string()));
    assert_eq!(parse(&[]), Ok(None));
    assert_eq!(parse(&["a.mdb", "--help"]), Ok(None));
    assert_eq!(
        parse(&["a.mdb", "--target", "out", "--password", "p", "--no-pause"]),
        Ok(Some(Options {
            source: "a.mdb".into(),
            target: Some("out".into()),
            password: Some("p".into()),
            pause: false,
        }))
    );
    assert!(parse(&["--target"]).is_err());
    assert!(parse(&["--nope"]).is_err());
    assert!(parse(&["a.mdb", "b.mdb"]).is_err());
}

#[test]
fn never_overwrites_a_file() {
    let folder = std::env::temp_dir().join(format!("mdb-rebuild-{}", std::process::id()));
    fs::create_dir_all(&folder).expect("folder");
    let options = Options {
        source: folder.join("data.mdb"),
        ..Options::default()
    };
    assert_eq!(target_path(&options, false), folder.join("data_rebuilt.mdb"));
    fs::write(folder.join("data_rebuilt.log"), "").expect("log");
    assert_eq!(target_path(&options, false), folder.join("data_rebuilt_2.mdb"));
    let elsewhere = Options {
        target: Some(PathBuf::from("out")),
        ..options
    };
    assert_eq!(
        target_path(&elsewhere, true),
        PathBuf::from("out").join("data_rebuilt.accdb")
    );
    fs::remove_dir_all(folder).expect("clean up");
}

#[test]
fn summarises_losses() {
    let mut report = Report::default();
    report.tables.push(TableResult {
        name: "A".into(),
        written: 2,
        header_rows: 2,
        ..TableResult::default()
    });
    assert_eq!(exit_code(&report), 0);
    report.tables.push(TableResult {
        name: "B".into(),
        written: 1,
        rejected: 1,
        header_rows: 2,
        damaged: vec!["X".into()],
        ..TableResult::default()
    });
    report.tables.push(TableResult {
        name: "C".into(),
        error: Some("broken".into()),
        ..TableResult::default()
    });
    report.warnings.push("note".into());
    assert_eq!(exit_code(&report), 2);
    assert_eq!(
        summary(&report),
        [
            "A: 2 of 2 rows",
            "B: 1 of 2 rows, 1 refused, values lost in X",
            "C: MISSING (broken)",
            "! note"
        ]
    );
}

#[test]
fn creates_every_column_type_and_descending_keys() {
    let engine = Fake::new("");
    let mut dao = Dao::create(&engine, "x.mdb", false).expect("create");
    let fields: Vec<Field> = [
        FieldType::Boolean,
        FieldType::Byte,
        FieldType::Integer,
        FieldType::Long,
        FieldType::Currency,
        FieldType::Single,
        FieldType::Double,
        FieldType::Date,
        FieldType::Binary(8),
        FieldType::Text(20),
        FieldType::LongBinary,
        FieldType::Memo,
        FieldType::Guid,
    ]
    .into_iter()
    .map(|kind| Field {
        name: "F".into(),
        kind,
        auto_number: false,
    })
    .collect();
    dao.create_table("T", &fields).expect("table");
    let mut values = vec![Value::Null; fields.len()];
    values[4] = Value::Currency(5);
    dao.add_row(&values).expect("row");
    dao.finish_table().expect("finish");
    let index = Index {
        name: "I".into(),
        primary: false,
        unique: false,
        ignore_nulls: false,
        columns: vec![("F".into(), true)],
    };
    dao.create_index("T", &index).expect("index");
    for kind in 1..=12 {
        assert!(engine.calls(&format!("CreateField(F, I4({kind})")) > 0, "{kind}");
    }
    assert_eq!(engine.calls("CreateField(F, I4(15))"), 1);
    assert_eq!(engine.calls("Value(Cy(5))"), 1);
    assert_eq!(engine.calls("Attributes(I4(1))"), 1);

    // A collection that cannot be read stops the table
    let broken = Fake::new("Fields.Item");
    let mut dao = Dao::create(&broken, "y.mdb", false).expect("create");
    assert!(dao.create_table("T", &fields[..1]).is_err());
}

#[test]
fn sets_properties_and_links_tables() {
    let (engine, report, _) = run("cases.mdb", "", None);
    assert!(report.warnings.iter().all(|w| !w.contains("linked")));
    assert_eq!(engine.calls("Connect(;DATABASE=linked.mdb)"), 2);
    assert_eq!(engine.calls("SourceTableName(REMOTE)"), 2);
    assert!(engine.calls("AllowZeroLength(Bool(false))") > 0);

    let engine = Fake::new("");
    let mut dao = Dao::create(&engine, "x.mdb", false).expect("create");
    let values = [
        PropertyValue::Boolean(true),
        PropertyValue::Byte(2),
        PropertyValue::Integer(3),
        PropertyValue::Long(4),
        PropertyValue::Text("short".into()),
        PropertyValue::Text("x".repeat(256)),
    ];
    for value in values {
        let property = Property {
            name: "Caption".into(),
            value,
        };
        dao.set_property("T", Some("F"), &property).expect("property");
    }
    for kind in [1, 2, 3, 4, 10, 12] {
        assert!(
            engine.calls(&format!("CreateProperty(Caption, I4({kind})")) > 0,
            "{kind}"
        );
    }
    let rule = Property {
        name: "ValidationRule".into(),
        value: PropertyValue::Text(">0".into()),
    };
    dao.set_property("T", None, &rule).expect("rule");
    assert_eq!(engine.calls("ValidationRule(>0)"), 1);

    // An existing property gets the value; if that fails too, the first message counts
    let caption = Property {
        name: "Caption".into(),
        value: PropertyValue::Text("c".into()),
    };
    let existing = Fake::new("Properties.Append");
    let mut dao = Dao::create(&existing, "y.mdb", false).expect("create");
    assert_eq!(dao.set_property("T", None, &caption), Ok(()));
    assert_eq!(existing.calls("Item.Value(c)"), 1);
    let neither = Fake::new("Propert");
    let mut dao = Dao::create(&neither, "z.mdb", false).expect("create");
    assert!(dao.set_property("T", None, &caption).is_err());
}
