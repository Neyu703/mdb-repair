//! Rules that no file can easily trigger.

use serde_json::json;

use jetdb::{ColumnType, ComplexValues, FileError, Value};

use crate::checks::{
    check_incident, check_names, error_finding, is_forbidden, is_garbled, is_impossible_date, needs_brackets,
    object_findings, Object, Table,
};
use crate::database::{cell, complex_cell, is_stored, kind, plain, Cell, ErrorKind, Kind, ReadError};
use crate::errors::explain;
use crate::export::{base_name, date, float, unique_name};
use crate::header;
use crate::message::{quoted, sorted};
use crate::rebuild::{currency, field_type, value, FieldType, Value as Stored};

fn named(name: &str, columns: &[&str]) -> Table {
    let columns = columns.iter().map(|c| (*c).to_owned()).collect();
    Table {
        name: name.to_owned(),
        columns,
        header_rows: 0,
        read_rows: 0,
        error: None,
    }
}

#[test]
fn name_rules() {
    for name in ["a.b", "a!", "[x]", "a`", "a\u{1}", " a", "a ", &"x".repeat(65)] {
        assert!(is_forbidden(name), "{name:?}");
    }
    for name in ["a b", "1a", "Date", "a-b", ""] {
        assert!(needs_brackets(name), "{name:?}");
    }
    assert!(!is_forbidden("Plain_1") && !needs_brackets("_Straße1"));
    let found = sorted(check_names(&[named("T", &["a", "A", "b."]), named("t", &[])]));
    let keys: Vec<&str> = found.iter().filter_map(|f| f["title"]["key"].as_str()).collect();
    assert_eq!(
        keys,
        [
            "names.duplicateTable.title",
            "names.duplicateColumn.title",
            "names.forbidden.columns.title"
        ]
    );
}

#[test]
fn incident_table_is_absent_without_it() {
    assert_eq!(check_incident(&[named("OTHER", &[])]).0, "absent");
}

#[test]
fn values_out_of_range() {
    assert!(is_impossible_date(f64::NAN) && is_impossible_date(3e6) && !is_impossible_date(45_000.0));
    assert!(is_garbled("a\u{fffd}") && !is_garbled("a\r\n\tb"));
}

#[test]
fn numbers_print_like_in_the_browser() {
    let printed: Vec<String> = [
        0.0,
        1.5,
        1e21,
        1e-7,
        -2.5e-9,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NAN,
    ]
    .map(float)
    .into();
    assert_eq!(
        printed,
        ["0", "1.5", "1e+21", "1e-7", "-2.5e-9", "Infinity", "-Infinity", "NaN"]
    );
}

#[test]
fn file_names() {
    assert_eq!(
        (base_name("a.b.mdb"), base_name("noext"), base_name("dot.")),
        ("a.b", "noext", "dot.")
    );
    let mut taken = std::collections::HashSet::new();
    let names: Vec<String> = ["A/B", "a?b", "a_b"]
        .iter()
        .map(|n| unique_name(n, &mut taken))
        .collect();
    assert_eq!(names, ["A_B", "a_b_2", "a_b_3"]);
}

#[test]
fn quoted_lists_count_the_rest() {
    assert_eq!(
        quoted(&["a", "b", "c"], 2),
        json!({ "items": ["a", "b"], "quoted": true, "more": 1 })
    );
}

#[test]
fn every_kind_of_error_is_explained() {
    let kinds = [
        ErrorKind::PageMissing,
        ErrorKind::OutOfRange,
        ErrorKind::PageType,
        ErrorKind::Definition,
        ErrorKind::Version,
        ErrorKind::Password,
        ErrorKind::Encryption,
        ErrorKind::Unknown,
    ];
    for kind in kinds {
        let explained = explain(&ReadError {
            kind,
            message: String::new(),
        });
        assert!(explained.key.starts_with("readError."));
        assert_eq!(
            explained.damage,
            !matches!(kind, ErrorKind::Version | ErrorKind::Password | ErrorKind::Encryption)
        );
    }
}

/// Page 0 in plain form, then scrambled like Access does.
fn page(signature: &[u8], version: u8, password: &[u8], key: u8, size: usize) -> Vec<u8> {
    let mut bytes = vec![0; size.max(4096)];
    bytes[4..4 + signature.len()].copy_from_slice(signature);
    bytes[0x14] = version;
    bytes[0x3e] = key;
    let days: f64 = 46_000.5;
    if version != 0 {
        bytes[0x72..0x7a].copy_from_slice(&days.to_le_bytes());
    }
    let mask = if version == 0 {
        [0; 4]
    } else {
        (days as i32).to_le_bytes()
    };
    let length = if version == 0 { 20 } else { 40 };
    for index in 0..length {
        bytes[0x42 + index] = password.get(index).copied().unwrap_or(0) ^ mask[index % 4];
    }
    let scrambled = if version == 0 { 126 } else { 128 };
    header::rc4(&[0xc7, 0xda, 0x39, 0x6b], &mut bytes[0x18..0x18 + scrambled]);
    bytes.truncate(size);
    bytes
}

fn titles(bytes: &[u8], size: usize) -> Vec<String> {
    sorted(header::findings(bytes, size))
        .iter()
        .filter_map(|f| f["title"]["key"].as_str().map(str::to_owned))
        .collect()
}

#[test]
fn header_findings() {
    let jet = b"Standard Jet DB";
    let both = titles(&page(jet, 1, b"x", 1, 4096), 4096);
    assert_eq!(both, ["header.passwordSet.title", "header.encoded.title"]);
    assert!(titles(&page(jet, 0, b"", 0, 4096), 4096).is_empty());
    assert_eq!(
        titles(&page(b"Standard ACE DB", 2, b"", 1, 4096), 4096),
        ["header.encrypted.title"]
    );
    assert_eq!(
        titles(&page(jet, 99, b"", 0, 4096), 3 << 30),
        ["header.overLimit.title", "header.unknownVersion.title"]
    );
    assert_eq!(
        titles(&page(jet, 1, b"", 0, 4096), 1_950_000_000 / 4096 * 4096),
        ["header.nearLimit.title"]
    );
    assert_eq!(titles(&page(jet, 1, b"", 0, 4096), 4097), ["header.truncated.title"]);
    assert_eq!(
        titles(&page(jet, 1, b"", 0, 100), 100),
        ["header.smallerThanPage.title"]
    );
    assert_eq!(titles(&[1; 64], 64), ["header.foreign.title"]);
    assert_eq!(
        titles(&page(b"Standard XYZ DB", 1, b"", 0, 4096), 4096),
        ["header.foreign.title"]
    );
    assert!(header::is_encrypted(&page(b"Standard ACE DB", 2, b"", 1, 4096)));
    assert_eq!(header::file_facts(b"", 0)["format"], serde_json::Value::Null);
    assert_eq!(
        header::file_facts(&page(jet, 0, b"x", 0, 4096), 4096)["hasPassword"],
        true
    );
    assert_eq!(header::unix_millis(f64::MAX), None);
}

#[test]
fn reader_values_and_errors_map_to_our_types() {
    assert_eq!(kind(ColumnType::BigInt), Kind::BigInt);
    assert_eq!(cell(Value::BigInt(5)), Cell::Integer(5));
    let cells = [
        Cell::Null,
        Cell::Bool(true),
        Cell::Integer(1),
        Cell::Float(1.5),
        Cell::Double(2.5),
        Cell::Binary(vec![1]),
    ];
    assert_eq!(
        cells.map(plain),
        [
            json!(null),
            json!(true),
            json!(1),
            json!(1.5),
            json!(2.5),
            json!("AQ==")
        ]
    );
    assert_eq!(complex_cell(Ok(ComplexValues::Unknown), 4), Cell::Integer(4));
    let gone = FileError::TableNotFound { name: "x".into() };
    assert_eq!(ReadError::from(gone).kind, ErrorKind::Unknown);
    let format = FileError::Format(jetdb::FormatError::UnknownVersion(9));
    assert_eq!(ReadError::from(format).kind, ErrorKind::Version);
}

#[test]
fn null_mask() {
    // two columns, then one byte of mask with the second bit set
    let row = [2, 0, 0b10];
    assert!(is_stored(&row, 2, 1) && !is_stored(&row, 2, 0) && !is_stored(&row, 2, 99));
    assert!(!is_stored(&[200], 1, 0));
}

#[test]
fn a_table_the_reader_cannot_handle_is_a_warning_not_damage() {
    let error = ReadError {
        kind: ErrorKind::Version,
        message: "m".into(),
    };
    let found = sorted(vec![error_finding("T", "tables.definitionUnreadable", &error)]);
    assert_eq!(found[0]["severity"], "warning");
    assert_eq!(found[0]["detail"]["values"]["consequence"], "");
}

#[test]
fn server_tables_and_relationships_are_reported() {
    let object = |name: &str, kind| Object {
        name: name.into(),
        kind,
        database: String::new(),
    };
    let all = [object("srv", 4), object("far", 6), object("~sq_x", 5)];
    let (lost, found) = object_findings(&all, 2);
    assert_eq!((lost.queries, lost.relationships), (0, 2));
    let found = sorted(found);
    let keys: Vec<&str> = found.iter().filter_map(|f| f["title"]["key"].as_str()).collect();
    assert_eq!(keys, ["objects.linked.title", "objects.odbc.title"]);
    assert_eq!(found[0]["detail"]["values"]["from"], "");
}

#[test]
fn no_date_prints_nothing() {
    assert_eq!(date(f64::MAX), "");
}

#[test]
fn turns_decimal_text_into_ten_thousandths() {
    assert_eq!(currency("12.5"), Some(125_000));
    assert_eq!(currency("-0.0001"), Some(-1));
    assert_eq!(currency("7.100000"), Some(71_000));
    for bad in [
        "1.00001",
        "",
        "a",
        "1.a",
        "--1",
        "+1",
        "99999999999999999999",
        "922337203685478",
    ] {
        assert_eq!(currency(bad), None, "{bad}");
    }
}

#[test]
fn chooses_the_new_column_type() {
    let of = |kind, precision, scale| field_type(kind, 600, precision, scale).0;
    assert_eq!(of(Kind::Numeric, 18, 4), FieldType::Currency);
    assert_eq!(of(Kind::Numeric, 18, 0), FieldType::Text(50));
    assert_eq!(of(Kind::Numeric, 10, 6), FieldType::Text(50));
    assert_eq!(of(Kind::Text, 0, 0), FieldType::Text(255));
    assert_eq!(of(Kind::Binary, 0, 0), FieldType::Binary(510));
    assert_eq!(of(Kind::Money, 0, 0), FieldType::Currency);
    assert_eq!(of(Kind::DateTimeExtended, 0, 0), FieldType::Text(50));
    assert_eq!(of(Kind::Other, 0, 0), FieldType::LongBinary);
}

#[test]
fn drops_only_values_the_new_column_cannot_hold() {
    assert_eq!(kind(ColumnType::DateTimeExtended), Kind::DateTimeExtended);
    assert_eq!(
        value(Cell::Binary(vec![1]), FieldType::LongBinary),
        Some(Stored::Binary(vec![1]))
    );
    assert_eq!(value(Cell::Null, FieldType::Boolean), Some(Stored::Boolean(false)));
    assert_eq!(
        value(Cell::Integer(300), FieldType::Integer),
        Some(Stored::Integer(300))
    );
    assert_eq!(value(Cell::Integer(1 << 40), FieldType::Long), None);
    assert_eq!(
        value(Cell::Integer(5), FieldType::Text(20)),
        Some(Stored::Text("5".into()))
    );
    assert_eq!(value(Cell::Float(f32::NAN), FieldType::Single), None);
    assert_eq!(value(Cell::Double(2.0), FieldType::Double), Some(Stored::Double(2.0)));
    assert_eq!(value(Cell::DateTime(3e6), FieldType::Date), None);
    assert_eq!(value(Cell::Text("long".into()), FieldType::Text(3)), None);
    assert_eq!(value(Cell::Binary(vec![0; 3]), FieldType::Binary(2)), None);
    assert_eq!(value(Cell::Text("x".into()), FieldType::Long), None);
}

#[test]
fn builds_the_connect_string_of_a_link() {
    use crate::database::linked_table;

    let file = linked_table("A", "MS Access;PWD=x", "d.mdb", "", false).expect("file link");
    assert_eq!(file.connect, "MS Access;PWD=x;DATABASE=d.mdb");
    assert_eq!((file.source.as_str(), file.location.as_str()), ("A", "d.mdb"));
    let server = linked_table("B", "DSN=s;PWD=x", "", "dbo.B", true).expect("server link");
    assert_eq!(server.connect, "ODBC;DSN=s;PWD=x");
    assert_eq!(server.location, "an ODBC source");
    let prefixed = linked_table("C", "ODBC;DSN=s", "", "C", true).expect("prefixed");
    assert_eq!(prefixed.connect, "ODBC;DSN=s");
    assert_eq!(linked_table("D", "", "", "", true), None);
    assert_eq!(linked_table("E", "", "", "", false), None);
}

#[test]
fn keeps_only_properties_with_a_setting() {
    use crate::database::{property, PropertyValue};

    let of = |value: Value| property("P", &value).map(|p| p.value);
    assert_eq!(of(Value::Byte(1)), Some(PropertyValue::Byte(1)));
    assert_eq!(of(Value::Long(2)), Some(PropertyValue::Long(2)));
    assert_eq!(of(Value::Text(String::new())), None);
    assert_eq!(of(Value::Null), None);
}

#[test]
fn names_links_without_a_source() {
    use crate::database::linked_table;
    use crate::rebuild::unlinked;

    let link = linked_table("B", "", "d.mdb", "B", false).expect("link");
    let names = vec!["C".to_owned(), "B".to_owned(), "A".to_owned()];
    assert_eq!(
        unlinked(names, std::slice::from_ref(&link)).as_deref(),
        Some("linked tables not carried over: A, C")
    );
    assert_eq!(unlinked(vec!["B".to_owned()], &[link]), None);
}

/// Only counts the links it is asked for.
struct Links(usize);

impl crate::rebuild::Target for Links {
    fn create_table(&mut self, _: &str, _: &[crate::rebuild::Field]) -> Result<(), String> {
        Ok(())
    }
    fn add_row(&mut self, _: &[Stored]) -> Result<(), String> {
        Ok(())
    }
    fn finish_table(&mut self) -> Result<(), String> {
        Ok(())
    }
    fn create_index(&mut self, _: &str, _: &crate::database::Index) -> Result<(), String> {
        Ok(())
    }
    fn create_relation(&mut self, _: &crate::database::Relation) -> Result<(), String> {
        Ok(())
    }
    fn create_query(&mut self, _: &crate::database::Query) -> Result<(), String> {
        Ok(())
    }
    fn set_property(&mut self, _: &str, _: Option<&str>, _: &crate::database::Property) -> Result<(), String> {
        Ok(())
    }
    fn link_table(&mut self, _: &crate::database::LinkedTable) -> Result<(), String> {
        self.0 += 1;
        Ok(())
    }
}

#[test]
fn never_asks_the_engine_for_an_odbc_link() {
    use crate::database::linked_table;
    use crate::rebuild::{link_again, Report};

    let mut target = Links(0);
    let mut report = Report::default();
    for connect in ["DSN=missing;UID=me;PWD=secret;Password = other", "odbc;DSN=missing"] {
        let link = linked_table("SERVER", connect, "", "dbo.T", true).expect("link");
        link_again(&mut target, &link, &mut report);
    }
    assert_eq!(target.0, 0);
    assert!(report.unlinked && report.warnings[0].contains("ODBC table SERVER (dbo.T)"));
    assert!(report.warnings[0].ends_with("link it in Access with ODBC;DSN=missing;UID=me"));
    // A file link is created as before
    let file = linked_table("A", "", "d.mdb", "A", false).expect("link");
    link_again(&mut target, &file, &mut report);
    assert_eq!((target.0, report.warnings.len()), (1, 2));
}

#[test]
fn reads_the_database_password_of_the_header() {
    use crate::header::database_password;

    let path = |name: &str| format!("{}/{name}", env!("CARGO_MANIFEST_DIR"));
    let sample = std::fs::read(path("../src/core/__fixtures__/sample.mdb")).expect("sample");
    let jet3 = std::fs::read(path("tests/fixtures/testV1997.mdb")).expect("jet 3");
    assert_eq!(database_password(&sample), None);
    assert_eq!(database_password(&jet3), None);

    // The stored bytes are hidden by XOR, so XOR on them sets a password
    let mut locked = sample;
    for (i, byte) in "Geh\u{e4}im".encode_utf16().flat_map(u16::to_le_bytes).enumerate() {
        locked[0x42 + i] ^= byte;
    }
    assert_eq!(database_password(&locked).as_deref(), Some("Geh\u{e4}im"));
    let mut locked = jet3;
    for (i, byte) in b"pw".iter().enumerate() {
        locked[0x42 + i] ^= byte;
    }
    assert_eq!(database_password(&locked).as_deref(), Some("pw"));

    let encrypted = std::fs::read(path("tests/fixtures/db2013-enc.accdb")).expect("encrypted");
    assert_eq!(database_password(&encrypted), None);
    assert_eq!(database_password(&[]), None);
}
