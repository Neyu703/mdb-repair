use std::cell::RefCell;
use std::fs;
use std::path::PathBuf;
use std::rc::Rc;

use mdb_core::database::{Database, Index, Property, PropertyValue};
use mdb_core::rebuild::{rebuild, Field, FieldType, Report, TableResult, Target, Value};
use mdb_rebuild::app::{
    choose, databases, enough_space, expand, lock_file, options, precheck, summary, target_path, worst, Options,
};
use mdb_rebuild::dao::Dao;
use mdb_rebuild::object::{Object, Var};
use mdb_rebuild::repair::{nothing_dropped, repair, Job, Settings};

/// Writes down every call; `refuse` names the calls that fail.
#[derive(Clone)]
struct Fake {
    path: String,
    log: Rc<RefCell<Vec<String>>>,
    refuse: &'static str,
    /// What the engine writes when it compacts or creates a database.
    writes: Rc<RefCell<Vec<u8>>>,
}

impl Fake {
    fn new(refuse: &'static str) -> Self {
        Self {
            path: "engine".into(),
            log: Rc::default(),
            refuse,
            writes: Rc::default(),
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
            Var::Missing => Var::Missing,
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
        let path = match name {
            "CompactDatabase" => args.get(1),
            "CreateDatabase" => args.first(),
            _ => None,
        };
        if let (Some(Var::Str(path)), false) = (path, self.writes.borrow().is_empty()) {
            fs::write(path, &*self.writes.borrow()).expect("engine writes");
        }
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
    let report = rebuild(&mut database, &mut dao, true, |_, _, _| {});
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
fn summarises_losses() {
    let mut report = Report::default();
    report.tables.push(TableResult {
        name: "A".into(),
        written: 2,
        header_rows: 2,
        ..TableResult::default()
    });
    assert!(report.complete());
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
    assert!(!report.complete());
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

fn scratch(name: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!("mdb-rebuild-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&folder);
    fs::create_dir_all(&folder).expect("folder");
    folder
}

struct Run {
    code: Result<u8, String>,
    log: String,
    engine: Fake,
    written: bool,
}

/// Repairs the fixture with an engine that writes `result` and refuses `refuse`.
fn fix(name: &str, result: Vec<u8>, refuse: &'static str, settings: Settings, answer: bool) -> Run {
    let folder = scratch(&format!(
        "repair-{name}-{}-{}{}{answer}",
        refuse.len(),
        result.len(),
        u8::from(settings.check) + 2 * u8::from(settings.rebuild) + 4 * u8::from(settings.no_index),
    ));
    let engine = Fake::new(refuse);
    *engine.writes.borrow_mut() = result;
    let target = folder.join("out.mdb");
    let mut log = Vec::new();
    let job = Job {
        source: fixture(name),
        password: None,
        work: &folder,
        target: &target,
        settings,
    };
    let code = repair(&engine, &job, &mut |_| answer, &mut |line| log.push(line));
    let written = target.exists();
    fs::remove_dir_all(folder).expect("clean up");
    Run {
        code,
        log: log.join("\n"),
        engine,
        written,
    }
}

#[test]
fn compacts_first_and_keeps_the_result_when_every_row_is_there() {
    let run = fix("sample.mdb", fixture("sample.mdb"), "", Settings::default(), false);
    assert_eq!(run.code, Ok(0), "{}", run.log);
    assert!(run.written);
    assert!(run.log.contains("compacted with the Access engine"));
    assert_eq!(run.engine.calls("CompactDatabase("), 1);
    assert_eq!(run.engine.calls("CreateDatabase("), 0);
    assert!(run.log.contains("index Id on STOERUNG was missing"), "{}", run.log);

    let run = fix(
        "sample.mdb",
        fixture("sample.mdb"),
        "Append(CreateIndex)",
        Settings::default(),
        false,
    );
    assert!(run.log.contains("cannot be created"), "{}", run.log);

    let no_index = Settings {
        no_index: true,
        ..Settings::default()
    };
    let run = fix("sample.mdb", fixture("sample.mdb"), "", no_index, false);
    assert_eq!(run.engine.calls("CreateIndex"), 0);
}

#[test]
fn only_checks_without_writing() {
    let check = Settings {
        check: true,
        ..Settings::default()
    };
    let run = fix("sample.mdb", fixture("sample.mdb"), "", check, false);
    assert_eq!(run.code, Ok(0));
    assert!(!run.written);
    assert!(run.log.contains("nothing was written"));
}

#[test]
fn rebuilds_when_compacting_fails_or_loses_rows() {
    let run = fix(
        "sample.mdb",
        fixture("sample.mdb"),
        "CompactDatabase",
        Settings::default(),
        false,
    );
    assert_eq!(run.code, Ok(0), "{}", run.log);
    assert!(run.log.contains("cannot compact the file: refused CompactDatabase"));
    assert_eq!(run.engine.calls("CreateDatabase("), 1);
    assert!(run.log.contains("every row that could be read is in the result"));

    // Another database than the original: every row is missing
    let run = fix("cases.mdb", fixture("sample.mdb"), "", Settings::default(), false);
    assert_eq!(run.code, Ok(2), "{}", run.log);
    assert!(run.log.contains("rows of the original are missing"), "{}", run.log);
    assert_eq!(run.engine.calls("CreateDatabase("), 1);

    // What the engine writes cannot be read
    let run = fix("sample.mdb", vec![0; 10], "", Settings::default(), false);
    assert!(run.code.expect_err("unreadable").contains("result cannot be read"));
    assert!(!run.written);
}

#[test]
fn asks_before_a_rebuild_that_loses_objects() {
    let rebuild_only = Settings {
        rebuild: true,
        ..Settings::default()
    };
    let run = fix(
        "vbaV2003.mdb",
        fixture("vbaV2003.mdb"),
        "CompactDatabase",
        Settings::default(),
        false,
    );
    assert!(run.code.expect_err("cancelled").contains("--rebuild"));
    assert!(!run.written);
    let run = fix(
        "vbaV2003.mdb",
        fixture("vbaV2003.mdb"),
        "CompactDatabase",
        Settings::default(),
        true,
    );
    assert!(run.written, "{}", run.log);
    let run = fix("vbaV2003.mdb", fixture("vbaV2003.mdb"), "", rebuild_only, false);
    assert!(run.written, "{}", run.log);
    assert_eq!(run.code, Ok(2));
    assert_eq!(run.engine.calls("CompactDatabase("), 0);
}

#[test]
fn opens_the_source_of_a_protected_file_with_its_password() {
    let engine = Fake::new("");
    mdb_rebuild::dao::compact(&engine, "a", "b", Some("pw")).expect("compact");
    assert_eq!(engine.calls("CompactDatabase(a, b, Missing, Missing, ;pwd=pw)"), 1);
    Dao::open(&engine, "b", None).expect("open").close(None).expect("close");
    assert_eq!(engine.calls("OpenDatabase(b, Bool(true), Bool(false), )"), 1);
}

#[test]
fn reads_the_arguments() {
    let parse = |args: &[&str]| options(args.iter().map(|a| a.to_string()));
    assert_eq!(
        parse(&[]),
        Ok(Some(Options {
            pause: true,
            ..Options::default()
        }))
    );
    assert_eq!(parse(&["a.mdb", "--help"]), Ok(None));
    assert_eq!(
        parse(&[
            "a.mdb",
            "b.mdb",
            "--target",
            "out",
            "--password",
            "p",
            "--no-pause",
            "--check",
            "--rebuild",
            "--no-index"
        ]),
        Ok(Some(Options {
            sources: vec!["a.mdb".into(), "b.mdb".into()],
            target: Some("out".into()),
            password: Some("p".into()),
            settings: Settings {
                check: true,
                rebuild: true,
                no_index: true
            },
            pause: false,
        }))
    );
    assert!(parse(&["--target"]).is_err());
    assert!(parse(&["--nope"]).is_err());
}

#[test]
fn finds_databases_and_never_overwrites_a_file() {
    let folder = scratch("names");
    for name in ["b.MDB", "a.accdb", "a_repaired.accdb", "note.txt", "a.laccdb"] {
        fs::write(folder.join(name), "").expect("file");
    }
    let found = databases(&folder);
    assert_eq!(found, [folder.join("a.accdb"), folder.join("b.MDB")]);
    assert_eq!(expand(std::slice::from_ref(&folder)), found);
    assert_eq!(expand(&["x.mdb".into()]), [PathBuf::from("x.mdb")]);
    assert_eq!(lock_file(&folder.join("a.accdb")), Some(folder.join("a.laccdb")));
    assert_eq!(lock_file(&folder.join("b.MDB")), None);

    let mut options = Options::default();
    let source = folder.join("data.mdb");
    assert_eq!(target_path(&options, &source, false), folder.join("data_repaired.mdb"));
    fs::write(folder.join("data_repaired.log"), "").expect("log");
    assert_eq!(
        target_path(&options, &source, false),
        folder.join("data_repaired_2.mdb")
    );
    options.settings.check = true;
    options.target = Some("out".into());
    assert_eq!(
        target_path(&options, &source, true),
        PathBuf::from("out").join("data_check.accdb")
    );
    fs::remove_dir_all(folder).expect("clean up");
}

#[test]
fn understands_the_start_menu() {
    let two: Vec<PathBuf> = vec!["a.mdb".into(), "b.mdb".into()];
    let one = &two[..1];
    assert_eq!(choose("", one), Some((one.to_vec(), false)));
    assert_eq!(choose("c", one), Some((one.to_vec(), true)));
    assert_eq!(choose("", &two), None);
    assert_eq!(choose("2", &two), Some((vec!["b.mdb".into()], false)));
    assert_eq!(choose("3", &two), None);
    assert_eq!(choose("0", &two), None);
    assert_eq!(choose("c A", &two), Some((two.clone(), true)));
    assert_eq!(
        choose("\"D:\\x y.mdb\"", &two),
        Some((vec!["D:\\x y.mdb".into()], false))
    );
}

#[test]
fn checks_the_file_before_copying() {
    let sample = fixture("sample.mdb");
    assert_eq!(precheck(&sample, sample.len() as u64), Ok(vec![]));
    assert!(precheck(b"nothing", 7).is_err());
    assert!(precheck(&sample, 3 << 30).is_err());
    let warnings = precheck(&sample, (2 << 30) - 1).expect("large");
    assert_eq!(warnings.len(), 2);
    let mut jet3 = sample;
    jet3[0x14] = 0;
    assert_eq!(precheck(&jet3, 2048), Ok(vec![]));

    assert_eq!(enough_space(100, None, Some(150)), Ok(()));
    assert!(enough_space(100, Some(299), None)
        .expect_err("full")
        .contains("temporary"));
    assert!(enough_space(100, None, Some(149)).expect_err("full").contains("target"));
    assert_eq!(worst(&[0, 2, 1]), 1);
    assert_eq!(worst(&[0, 2]), 2);
    assert_eq!(worst(&[]), 0);
}

/// Like `fix`, for a run that needs a password or a target of its own.
fn fix_with(
    case: &str,
    source: Vec<u8>,
    result: Vec<u8>,
    password: Option<&str>,
    refuse: &'static str,
    target: &str,
) -> (Result<u8, String>, String, Fake) {
    let folder = scratch(case);
    let engine = Fake::new(refuse);
    *engine.writes.borrow_mut() = result;
    let mut log = Vec::new();
    let target = folder.join(target);
    let job = Job {
        source,
        password,
        work: &folder,
        target: &target,
        settings: Settings::default(),
    };
    let code = repair(&engine, &job, &mut |_| true, &mut |line| log.push(line));
    fs::remove_dir_all(folder).expect("clean up");
    (code, log.join("\n"), engine)
}

#[test]
fn keeps_the_password() {
    let locked = fixture("db2007-enc.accdb");
    let (code, log, engine) = fix_with("pw", locked.clone(), locked.clone(), Some("Test123"), "", "out.accdb");
    assert_eq!(code, Ok(0), "{log}");
    assert_eq!(engine.calls("NewPassword"), 0);

    // A password of a file that is not encrypted: without the right one nothing is written
    let open = fixture("sample.mdb");
    let mut guarded = open.clone();
    for (i, byte) in [b'x', 0].iter().enumerate() {
        guarded[0x42 + i] ^= byte;
    }
    for wrong in [None, Some("y")] {
        let (code, _, engine) = fix_with("pw7", guarded.clone(), open.clone(), wrong, "", "out.mdb");
        assert!(code.expect_err("locked").contains("password"));
        assert_eq!(engine.calls("CompactDatabase("), 0);
    }

    // Compacting kept it: the result is opened with it, and it is not set a second time
    let (code, log, engine) = fix_with("pw8", guarded.clone(), guarded, Some("x"), "", "out.mdb");
    assert_eq!(code, Ok(0), "{log}");
    assert_eq!(engine.calls("Bool(true), Bool(false), ;pwd=x)"), 1);
    assert_eq!(engine.calls("NewPassword"), 0);

    // Compacting dropped the password: it is set again
    let (code, log, engine) = fix_with("pw2", open.clone(), open.clone(), Some("x"), "", "out.mdb");
    assert_eq!(code, Ok(0), "{log}");
    assert_eq!(engine.calls("NewPassword(, x)"), 1);

    // The rebuild cannot set it
    let (code, log, _) = fix_with("pw3", open.clone(), open.clone(), Some("x"), "NewPassword", "out.mdb");
    assert!(log.contains("password could not be set"), "{log}");
    assert!(log.contains("the result has no password"), "{log}");
    assert_eq!(code, Ok(2));

    let (code, _, _) = fix_with("pw4", open.clone(), locked, None, "", "out.mdb");
    assert!(code.expect_err("locked").contains("result cannot be read"));
    // A source only the engine can open is compacted, but counts as incomplete
    let (code, log, _) = fix_with("pw5", vec![0; 10], open.clone(), None, "", "out.mdb");
    assert_eq!(code, Ok(2), "{log}");
    let (code, _, _) = fix_with("pw6", open.clone(), open, None, "", "missing/out.mdb");
    assert!(code.expect_err("no folder").contains("cannot write the result"));
}

#[test]
fn logs_rows_the_engine_recovered() {
    let full = fixture("sample.mdb");
    let mut damaged = full.clone();
    // Each table definition points to its usage map; moving the map's start behind the file loses the rows
    for page in (3..damaged.len() / 4096)
        .filter(|p| full[p * 4096] == 2)
        .collect::<Vec<_>>()
    {
        let at = page * 4096 + 0x37;
        let row = usize::from(damaged[at]);
        let map_page = u32::from_le_bytes([damaged[at + 1], damaged[at + 2], damaged[at + 3], 0]) as usize;
        if map_page == 0 || map_page >= damaged.len() / 4096 {
            continue;
        }
        let entry = map_page * 4096 + 0x0e + 2 * row;
        let start = usize::from(u16::from_le_bytes([damaged[entry], damaged[entry + 1]]) & 0x1fff);
        let map = map_page * 4096 + start;
        if damaged[map] == 0 {
            damaged[map + 1..map + 5].copy_from_slice(&1_000_000u32.to_le_bytes());
        }
    }
    let (code, log, _) = fix_with("more", damaged, full, None, "", "out.mdb");
    assert_eq!(code, Ok(0), "{log}");
    assert!(log.contains("0 rows of the original are missing"), "{log}");
}

#[test]
fn counts_dropped_records() {
    assert_eq!(nothing_dropped(2, 2), Ok(()));
    assert!(nothing_dropped(0, 3).expect_err("dropped").contains("3 damaged"));
}

#[test]
fn counts_a_snapshot_of_an_open_database_as_incomplete() {
    assert_eq!(mdb_rebuild::app::lock_state(true).1, 0);
    let (warning, code) = mdb_rebuild::app::lock_state(false);
    assert!(warning.contains("snapshot"));
    assert_eq!(code, 2);
}

#[test]
fn lets_the_engine_compact_a_file_the_reader_cannot_open() {
    let folder = scratch("unread");
    // Only the header page: the reader finds no catalog
    let source = fixture("sample.mdb")[..4096].to_vec();
    assert!(Database::open(source.clone(), None).is_err());
    let target = folder.join("out.mdb");
    let run = |refuse: &'static str, settings: Settings| {
        let engine = Fake::new(refuse);
        *engine.writes.borrow_mut() = fixture("sample.mdb");
        let mut log = Vec::new();
        let job = Job {
            source: source.clone(),
            password: None,
            work: &folder,
            target: &target,
            settings,
        };
        let code = repair(&engine, &job, &mut |_| false, &mut |line| log.push(line));
        (code, log.join("\n"))
    };

    let check = Settings {
        check: true,
        ..Settings::default()
    };
    let (code, log) = run("", check);
    assert_eq!(code, Ok(2), "{log}");
    assert!(!target.exists());

    let (code, log) = run("", Settings::default());
    assert_eq!(code, Ok(2), "{log}");
    assert!(log.contains("the rows are not compared"), "{log}");
    assert!(target.exists());

    let (code, _) = run("CompactDatabase", Settings::default());
    assert!(code.expect_err("refused").contains("cannot compact it either"));

    let rebuild = Settings {
        rebuild: true,
        ..Settings::default()
    };
    let (code, _) = run("", rebuild);
    assert!(code.expect_err("no rebuild").contains("cannot be rebuilt"));
    fs::remove_dir_all(folder).expect("clean up");
}
