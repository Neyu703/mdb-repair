//! The CSV and ZIP export.

use mdb_core::database::Database;
use mdb_core::export::{export, Export, Request};

fn open(path: &str, password: Option<&str>) -> Database {
    Database::open(std::fs::read(path).expect("fixture"), password).expect("database")
}

fn rows(database: &mut Database, tables: &[&str], zip: bool, delimiter: char) -> Export {
    let request = Request {
        file_name: "some.file.mdb".into(),
        tables: tables.iter().map(|t| (*t).to_owned()).collect(),
        zip,
        delimiter,
    };
    export(database, &request).expect("export")
}

fn text(export: &Export) -> String {
    String::from_utf8(export.download.as_ref().expect("download").data.clone()).expect("utf8")
}

#[test]
fn writes_every_type_the_way_the_page_did_before() {
    let mut database = open("tests/fixtures/cases.mdb", None);
    let export = rows(&mut database, &["KEYS"], false, ';');
    assert_eq!(export.download.as_ref().expect("download").name, "some.file_KEYS.csv");
    let csv = text(&export);
    assert!(
        csv.starts_with("\u{feff}NUMBER;KEYS_ID;TEXT;WHEN;GUID;RAW;SMALL;BIG;OK;BYTE;SHORT\r\n"),
        "{csv}"
    );
    assert!(csv.contains("1;7;plain;2020-01-02 03:04:05;"), "{csv}");
    assert!(csv.contains(";AQIDBAU=;1.5;1e+300;TRUE;1;2\r\n"), "{csv}");
    assert!(csv.contains(";1e-9;FALSE;;\r\n"), "{csv}");
    assert!(csv.contains("\"a;b \"\"c\"\"\r\n\""), "{csv}");
    assert_eq!(export.tables[0]["rows"], 3);
}

#[test]
fn writes_attachments_as_json() {
    let mut database = open("tests/fixtures/complexDataTestV2007.accdb", None);
    let csv = text(&rows(&mut database, &["Table1"], false, ','));
    assert!(csv.contains("\"\"name\"\":\"\"test_data.txt\"\""), "{csv}");
    assert!(csv.contains("value1"), "{csv}");
}

#[test]
fn packs_tables_into_a_zip_and_names_the_ones_it_cannot_read() {
    let mut database = open("tests/fixtures/cases.mdb", None);
    let export = rows(&mut database, &["KEYS", "NOTES", "no such table"], true, ',');
    let download = export.download.expect("download");
    assert_eq!(
        (download.name.as_str(), download.kind),
        ("some.file_tables.zip", "application/zip")
    );
    assert_eq!(&download.data[..2], b"PK");
    assert_eq!(export.tables[2]["unreadable"], true);
}

#[test]
fn offers_no_download_without_a_readable_table() {
    let mut database = open("tests/fixtures/db2013-enc.accdb", Some("1234"));
    assert!(rows(&mut database, &["nothing"], false, ',').download.is_none());
}

#[test]
fn names_the_columns_whose_values_are_lost() {
    let mut bytes = std::fs::read("tests/fixtures/cases.mdb").expect("fixture");
    let marker: Vec<u8> = "MARKERMARKER".bytes().collect();
    let wide: Vec<u8> = "MARKERMARKER".encode_utf16().flat_map(u16::to_le_bytes).collect();
    let at = [marker, wide]
        .iter()
        .find_map(|needle| bytes.windows(needle.len()).position(|w| w == needle.as_slice()))
        .expect("memo");
    let page = at / 4096;
    bytes[page * 4096..(page + 1) * 4096].fill(0);
    let mut database = Database::open(bytes, None).expect("database");
    let export = rows(&mut database, &["NOTES"], false, ',');
    assert_eq!(export.tables[0]["damaged"][0], "BODY");
}
