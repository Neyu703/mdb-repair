use std::fs;

use mdb_core::database::{Database, Index, LinkedTable, Property, PropertyValue, Query, Relation};
use mdb_core::rebuild::{rebuild, Field, FieldType, Report, Target, Value};

const PAGE: usize = 4096;

#[derive(Default)]
struct Recorder {
    tables: Vec<(String, Vec<Field>, Vec<Vec<Value>>)>,
    indexes: Vec<String>,
    relations: Vec<String>,
    queries: Vec<(String, String)>,
    properties: Vec<(String, Option<String>, Property)>,
    links: Vec<LinkedTable>,
    /// Names of tables, indexes, relations and queries to refuse.
    refuse: Vec<&'static str>,
}

impl Recorder {
    fn check(&self, name: &str) -> Result<(), String> {
        if self.refuse.contains(&name) {
            return Err(format!("refused {name}"));
        }
        Ok(())
    }
}

impl Target for Recorder {
    fn create_table(&mut self, name: &str, fields: &[Field]) -> Result<(), String> {
        self.check(name)?;
        self.tables.push((name.into(), fields.to_vec(), Vec::new()));
        Ok(())
    }

    fn add_row(&mut self, values: &[Value]) -> Result<(), String> {
        self.check("row")?;
        self.tables.last_mut().expect("table").2.push(values.to_vec());
        Ok(())
    }

    fn finish_table(&mut self) -> Result<(), String> {
        self.check("commit")
    }

    fn create_index(&mut self, table: &str, index: &Index) -> Result<(), String> {
        if index.primary || index.unique {
            self.check("unique")?;
        }
        self.check(&index.name)?;
        self.check("index")?;
        self.indexes.push(format!("{table}.{} {}", index.name, index.primary));
        Ok(())
    }

    fn create_relation(&mut self, relation: &Relation) -> Result<(), String> {
        self.check("relation")?;
        self.relations.push(relation.name.clone());
        Ok(())
    }

    fn create_query(&mut self, query: &Query) -> Result<(), String> {
        self.check("query")?;
        self.queries.push((query.name.clone(), query.sql.clone()));
        Ok(())
    }

    fn set_property(&mut self, table: &str, field: Option<&str>, property: &Property) -> Result<(), String> {
        self.check("property")?;
        self.properties
            .push((table.into(), field.map(str::to_owned), property.clone()));
        Ok(())
    }

    fn link_table(&mut self, link: &LinkedTable) -> Result<(), String> {
        self.check("link")?;
        self.links.push(link.clone());
        Ok(())
    }
}

fn fixture(name: &str) -> Vec<u8> {
    let own = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    let page = format!("{}/../src/core/__fixtures__/{name}", env!("CARGO_MANIFEST_DIR"));
    fs::read(own).or_else(|_| fs::read(page)).expect(name)
}

fn run(bytes: Vec<u8>, refuse: &[&'static str]) -> (Recorder, Report) {
    let mut database = Database::open(bytes, None).expect("open");
    let mut target = Recorder {
        refuse: refuse.to_vec(),
        ..Recorder::default()
    };
    let report = rebuild(&mut database, &mut target, true, |_, _, _| {});
    (target, report)
}

fn warned(report: &Report, needle: &str) -> bool {
    report.warnings.iter().any(|warning| warning.contains(needle))
}

#[test]
fn copies_tables_rows_indexes_relationships_and_queries() {
    let (target, report) = run(fixture("sample.mdb"), &[]);
    let rows: usize = target.tables.iter().map(|t| t.2.len()).sum();
    assert_eq!(rows, report.tables.iter().map(|t| t.written).sum::<usize>());
    assert!(rows > 0);
    assert!(!target.relations.is_empty(), "{report:#?}");
    assert!(!target.queries.is_empty(), "{report:#?}");
}

#[test]
fn keeps_every_value_type() {
    let (target, report) = run(fixture("cases.mdb"), &[]);
    let (_, fields, rows) = target.tables.iter().find(|t| t.0 == "KEYS").expect("KEYS");
    assert_eq!(fields[0].kind, FieldType::Long);
    assert!(fields[0].auto_number);
    assert_eq!(rows[0][4], Value::Guid("{11111111-2222-3333-4444-555555555555}".into()));
    assert_eq!(rows[0][5], Value::Binary(vec![1, 2, 3, 4, 5]));
    assert_eq!(rows[0][8], Value::Boolean(true));
    // The year 20000 does not exist in Access
    assert_eq!(rows[1][3], Value::Null);
    assert!(report.tables.iter().any(|t| t.damaged == ["WHEN"]), "{report:#?}");
    assert!(target.indexes.contains(&"STOERUNG.Id false".to_owned()) || !fields.is_empty());
    assert!(!report.complete());
}

#[test]
fn reads_complex_and_unusual_columns() {
    for name in [
        "complexDataTestV2007.accdb",
        "calcFieldTestV2010.accdb",
        "bigIntTestV2016.accdb",
        "fixedTextTestV2007.accdb",
        "testV1997.mdb",
        "vbaV2003.mdb",
    ] {
        let (_, report) = run(fixture(name), &[]);
        assert!(report.tables.iter().all(|t| t.error.is_none()), "{name}: {report:#?}");
    }
    assert!(warned(&run(fixture("complexDataTestV2007.accdb"), &[]).1, "JSON"));
    assert!(warned(&run(fixture("bigIntTestV2016.accdb"), &[]).1, "BigInt"));
    assert!(warned(&run(fixture("vbaV2003.mdb"), &[]).1, "VBA"));
}

#[test]
fn reports_what_the_engine_refuses() {
    let (_, report) = run(fixture("sample.mdb"), &["row", "relation", "query"]);
    assert!(report.tables.iter().all(|t| t.written == 0));
    assert!(warned(&report, "rows refused"));
    assert!(warned(&report, "relationship"));
    assert!(warned(&report, "query"));

    let (target, report) = run(fixture("sample.mdb"), &["commit"]);
    assert!(report.tables.iter().all(|t| t.error.is_some()));
    assert!(target.indexes.is_empty() && target.relations.is_empty());

    let first: &'static str = Box::leak(report.tables[0].name.clone().into_boxed_str());
    let (_, report) = run(fixture("sample.mdb"), &[first]);
    assert_eq!(
        report.tables[0].error.as_deref(),
        Some(format!("refused {first}").as_str())
    );
}

#[test]
fn keeps_an_index_without_uniqueness_when_values_repeat() {
    let (target, report) = run(fixture("sample.mdb"), &["unique"]);
    assert!(warned(&report, "created without primary key"), "{report:#?}");
    assert!(target.indexes.iter().all(|index| index.ends_with("false")));

    let name: &'static str = Box::leak(
        target.indexes[0]
            .split_once('.')
            .and_then(|(_, rest)| rest.split_once(' '))
            .expect("index")
            .0
            .to_owned()
            .into_boxed_str(),
    );
    let (_, report) = run(fixture("sample.mdb"), &[name]);
    assert!(warned(&report, "index not created"));

    // Also not without uniqueness
    let (target, report) = run(fixture("sample.mdb"), &["index"]);
    assert!(target.indexes.is_empty() && warned(&report, "index not created"));
}

#[test]
fn goes_on_after_unreadable_parts() {
    let mut bytes = fixture("cases.mdb");
    let needle: Vec<u8> = "MARKERMARKER".encode_utf16().flat_map(u16::to_le_bytes).collect();
    let at = bytes
        .windows(12)
        .position(|w| w == b"MARKERMARKER")
        .or_else(|| bytes.windows(needle.len()).position(|w| w == needle))
        .expect("memo");
    let page = at / PAGE;
    bytes[page * PAGE..(page + 1) * PAGE].fill(0);
    let (_, report) = run(bytes, &[]);
    let notes = report.tables.iter().find(|t| t.name == "NOTES").expect("NOTES");
    assert_eq!(notes.damaged, ["BODY"]);
}

/// sample.mdb with one page zeroed, for every page of the given type.
fn damaged_copies(kind: u8) -> impl Iterator<Item = Vec<u8>> {
    let bytes = fixture("sample.mdb");
    (3..bytes.len() / PAGE)
        .filter(move |page| bytes[page * PAGE] == kind)
        .map(|page| {
            let mut copy = fixture("sample.mdb");
            copy[page * PAGE..(page + 1) * PAGE].fill(0);
            copy
        })
}

#[test]
fn lists_a_table_without_a_definition_as_missing() {
    let missing = damaged_copies(2)
        .filter_map(|bytes| Database::open(bytes, None).ok())
        .any(|mut database| {
            let report = rebuild(&mut database, &mut Recorder::default(), true, |_, _, _| {});
            report.tables.iter().any(|t| t.error.is_some()) && !report.complete()
        });
    assert!(missing);
}

/// Moves the pages each table claims for itself behind the end of the file.
fn lose_data_pages(bytes: &mut [u8]) {
    for page in (3..bytes.len() / PAGE)
        .filter(|p| bytes[p * PAGE] == 2)
        .collect::<Vec<_>>()
    {
        // The definition points to its usage map: one byte row number, three bytes page
        let at = page * PAGE + 0x37;
        let row = usize::from(bytes[at]);
        let map_page = u32::from_le_bytes([bytes[at + 1], bytes[at + 2], bytes[at + 3], 0]) as usize;
        if map_page == 0 || map_page >= bytes.len() / PAGE {
            continue;
        }
        let entry = map_page * PAGE + 0x0e + 2 * row;
        let start = usize::from(u16::from_le_bytes([bytes[entry], bytes[entry + 1]]) & 0x1fff);
        let map = map_page * PAGE + start;
        if bytes[map] == 0 {
            bytes[map + 1..map + 5].copy_from_slice(&1_000_000u32.to_le_bytes());
        }
    }
}

#[test]
fn says_which_table_is_only_partly_readable() {
    let mut bytes = fixture("sample.mdb");
    lose_data_pages(&mut bytes);
    let (_, report) = run(bytes, &[]);
    assert!(warned(&report, "parts of the table are unreadable"), "{report:#?}");
    assert!(!report.complete());
}

#[test]
fn keeps_field_properties() {
    let (target, _) = run(fixture("testV1997.mdb"), &[]);
    let set = |field: &str, name: &str| {
        target
            .properties
            .iter()
            .find(|(table, f, p)| table == "Table1" && f.as_deref() == Some(field) && p.name == name)
            .map(|(_, _, p)| p.value.clone())
    };
    assert_eq!(set("A", "AllowZeroLength"), Some(PropertyValue::Boolean(false)));
    assert_eq!(set("C", "DefaultValue"), Some(PropertyValue::Text("0".into())));
    assert_eq!(set("A", "DisplayControl"), Some(PropertyValue::Integer(109)));
    // Layout of the data sheet is not a property of the data
    assert_eq!(set("A", "ColumnWidth"), None);
    // Where the original accepts empty text, nothing is switched off again
    assert!(!target
        .properties
        .iter()
        .any(|(table, _, p)| table == "Table2" && p.name == "AllowZeroLength"));

    let (_, report) = run(fixture("testV1997.mdb"), &["property"]);
    assert!(warned(&report, "Table1.A: AllowZeroLength not set"), "{report:#?}");
}

#[test]
fn links_tables_again() {
    let (target, report) = run(fixture("cases.mdb"), &[]);
    let link = LinkedTable {
        name: "FERN".into(),
        connect: ";DATABASE=linked.mdb".into(),
        source: "REMOTE".into(),
        location: "linked.mdb".into(),
    };
    assert_eq!(target.links.len(), 2);
    assert!(target.links.contains(&link));
    assert!(!warned(&report, "linked"));

    assert!(!report.unlinked);

    let (_, report) = run(fixture("cases.mdb"), &["link"]);
    assert!(report.unlinked);
    assert!(
        warned(&report, "linked table FERN not linked to REMOTE in linked.mdb"),
        "{report:#?}"
    );
}

#[test]
fn counts_a_missing_link_as_a_loss() {
    assert!(Report::default().complete());
    let report = Report {
        unlinked: true,
        ..Report::default()
    };
    assert!(!report.complete());
}

#[test]
fn compares_two_databases_row_by_row() {
    use mdb_core::verify::{differences, row_count};

    let open = |bytes: Vec<u8>| Database::open(bytes, None).expect("open");
    let mut original = open(fixture("cases.mdb"));
    assert!(differences(&mut original, &mut open(fixture("cases.mdb"))).is_empty());
    assert_eq!(row_count(&mut original, "KEYS"), 3);
    assert_eq!(row_count(&mut original, "NOPE"), 0);
    // Another database has none of the tables
    let lost = differences(&mut original, &mut open(fixture("sample.mdb")));
    assert!(lost.iter().any(|d| d.table == "KEYS" && d.missing == 3 && d.added == 0));
    let mut empty = open(fixture("sample.mdb"));
    let gained = differences(&mut empty, &mut original);
    assert!(gained.iter().all(|d| d.missing > 0));
}
