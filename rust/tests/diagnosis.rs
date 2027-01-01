//! The checks against real, encrypted and deliberately damaged databases.

use mdb_core::checks::Options;
use mdb_core::diagnosis::diagnose;
use serde_json::Value;

const SAMPLE: &str = "../src/core/__fixtures__/sample.mdb";
const PAGE: usize = 4096;

fn fixture(name: &str) -> Vec<u8> {
    let path = if name == "sample.mdb" {
        SAMPLE.to_owned()
    } else {
        format!("tests/fixtures/{name}")
    };
    std::fs::read(path).expect("fixture")
}

fn run(bytes: Vec<u8>, options: Options, password: Option<&str>) -> Value {
    diagnose(bytes, options, password, |_, _, _| {})
}

fn check(bytes: Vec<u8>) -> Value {
    run(bytes, Options::default(), None)
}

fn only(checks: &[&str], row_limit: usize) -> Options {
    let mut enabled = [false; 8];
    for (index, id) in mdb_core::checks::CHECK_IDS.iter().enumerate() {
        enabled[index] = checks.contains(id);
    }
    Options { enabled, row_limit }
}

/// "check|severity|title|table|column" per finding.
fn brief(result: &Value) -> Vec<String> {
    let findings = result["report"]["findings"]
        .as_array()
        .or_else(|| result["findings"].as_array())
        .expect("findings");
    findings
        .iter()
        .map(|f| {
            let parts = [
                &f["check"],
                &f["severity"],
                &f["title"]["key"],
                &f["table"],
                &f["column"],
            ];
            parts.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join("|")
        })
        .collect()
}

fn table<'a>(result: &'a Value, name: &str) -> &'a Value {
    result["report"]["tables"]
        .as_array()
        .expect("tables")
        .iter()
        .find(|t| t["name"] == name)
        .expect("table")
}

fn find(bytes: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    bytes[from..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|at| at + from)
}

#[test]
fn reads_the_sample_and_reports_progress() {
    let mut seen = Vec::new();
    let result = diagnose(fixture("sample.mdb"), Options::default(), None, |done, total, name| {
        seen.push((done, total, name.to_owned()))
    });
    assert_eq!(result["report"]["verdict"], "rescuable");
    assert_eq!(result["report"]["file"]["format"], "Jet 4 (Access 2000–2003)");
    assert_eq!(result["report"]["file"]["creationDate"], "2026-11-26T11:57:12.365Z");
    assert_eq!(result["report"]["incidentTable"], "with-id");
    assert_eq!(result["report"]["lost"]["queries"], 2);
    assert_eq!(result["report"]["lost"]["relationships"], 1);
    assert_eq!(table(&result, "STOERUNG")["readRows"], 3);
    assert_eq!(seen[0], (0, 3, "STOERUNG".to_owned()));
    assert_eq!(
        brief(&result),
        [
            "names|info|names.brackets.columns.title|VERSION",
            "incident|info|incident.detected.title|STOERUNG"
        ]
    );
}

#[test]
fn finds_keys_values_names_and_objects() {
    let result = check(fixture("cases.mdb"));
    let found = brief(&result);
    for expected in [
        "keys|error|keys.autoDuplicate.title|KEYS|NUMBER",
        "keys|warning|keys.idDuplicate.title|KEYS|KEYS_ID",
        "keys|warning|keys.empty.title|KEYS|KEYS_ID",
        "values|warning|values.garbled.title|KEYS|TEXT",
        "values|warning|values.impossibleDate.title|KEYS|WHEN",
        "names|info|names.brackets.tables.title",
        "names|info|names.brackets.columns.title|Order Details",
        "objects|warning|objects.linked.title",
        "objects|info|objects.leftovers.title",
        "incident|warning|incident.noId.title|STOERUNG",
    ] {
        assert!(found.iter().any(|f| f == expected), "{expected} missing in {found:#?}");
    }
    assert_eq!(result["report"]["verdict"], "damaged");
    assert_eq!(result["report"]["incidentTable"], "without-id");
}

#[test]
fn limits_the_rows_of_the_key_and_value_checks() {
    let keys = only(&["keys", "values"], 1);
    let result = run(fixture("cases.mdb"), keys, None);
    assert_eq!(brief(&result), Vec::<String>::new());
    assert_eq!(result["report"]["verdict"], "unchecked");
    assert_eq!(table(&result, "KEYS")["readRows"], 3);
    // with the tables check every row is read, the limit only holds for keys and values
    let result = run(fixture("cases.mdb"), only(&["tables", "keys"], 1), None);
    assert_eq!(brief(&result), Vec::<String>::new());
}

#[test]
fn reads_no_rows_when_no_check_needs_them() {
    let result = run(fixture("sample.mdb"), only(&["names"], 0), None);
    assert_eq!(table(&result, "STOERUNG")["readRows"], 3);
    assert_eq!(result["report"]["lost"], Value::Null);
}

#[test]
fn reports_forms_and_modules_as_lost() {
    let result = check(fixture("vbaV2003.mdb"));
    assert!(result["report"]["lost"]["modules"].as_u64() > Some(0));
    assert!(brief(&result).contains(&"objects|info|objects.fallback.title".to_owned()));
}

#[test]
fn reads_complex_columns_fixed_text_and_access_97() {
    let result = check(fixture("complexDataTestV2007.accdb"));
    assert_eq!(result["report"]["verdict"], "rescuable");
    assert!(brief(&result)
        .iter()
        .any(|f| f.starts_with("columns|info|columns.complex.title")));
    assert_eq!(
        check(fixture("fixedTextTestV2007.accdb"))["report"]["verdict"],
        "rescuable"
    );
    assert_eq!(
        check(fixture("testV1997.mdb"))["report"]["file"]["format"],
        "Jet 3 (Access 97)"
    );
}

#[test]
fn asks_for_the_password_of_encrypted_files() {
    for (name, password, rows) in [("db2007-enc.accdb", "Test123", 1), ("db2013-enc.accdb", "1234", 7)] {
        let missing = run(fixture(name), Options::default(), None);
        assert_eq!(missing["password"], "needed", "{name}");
        assert_eq!(
            run(fixture(name), Options::default(), Some("no"))["password"],
            "wrong",
            "{name}"
        );
        let open = run(fixture(name), Options::default(), Some(password));
        assert_eq!(open["report"]["tables"][0]["readRows"], rows, "{name}");
    }
}

#[test]
fn names_an_encryption_it_cannot_read() {
    let mut bytes = fixture("db2013-enc.accdb");
    // Break the encryption descriptor behind the fixed header of page 0
    let at = find(&bytes, b"<?xml", 0).expect("descriptor");
    bytes[at - 8..at + 200].fill(0x77);
    let result = run(bytes, Options::default(), Some("1234"));
    assert_eq!(result["error"]["key"], "worker.encryptionUnsupported");
}

#[test]
fn explains_files_it_cannot_open() {
    for (bytes, key) in [
        (Vec::new(), "header.empty.title"),
        (b"not a database".to_vec(), "header.foreign.title"),
        (fixture("sample.mdb")[..1000].to_vec(), "header.smallerThanPage.title"),
    ] {
        let result = check(bytes);
        assert_eq!(result["error"]["key"], "worker.unreadable");
        assert!(brief(&result).iter().any(|f| f.contains(key)), "{key}");
    }
    // A sound header in front of nothing: the reader's own reason is shown
    let mut bytes = fixture("sample.mdb");
    bytes[PAGE..].fill(0);
    assert!(brief(&check(bytes))
        .iter()
        .any(|f| f.contains("header.unreadable.title")));
}

/// The first page of the sample that holds rows of STOERUNG.
fn data_page(bytes: &[u8]) -> usize {
    find(bytes, b"P\0u\0m\0p\0e\0", 0)
        .or_else(|| find(bytes, b"Pumpe", 0))
        .expect("row")
        / PAGE
}

#[test]
fn reports_missing_rows_of_a_damaged_page() {
    let mut bytes = fixture("sample.mdb");
    let page = data_page(&bytes);
    bytes[page * PAGE..(page + 1) * PAGE].fill(0);
    let result = check(bytes);
    assert!(brief(&result).contains(&"tables|error|tables.rowsMissing.title|STOERUNG".to_owned()));
    assert_eq!(table(&result, "STOERUNG")["error"]["key"], "tables.missingWhileReading");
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
fn reports_a_table_whose_pages_are_gone() {
    let mut bytes = fixture("sample.mdb");
    lose_data_pages(&mut bytes);
    let result = check(bytes);
    assert!(
        brief(&result)
            .iter()
            .any(|f| f.starts_with("tables|error|tables.unreadable.title")),
        "{result:#}"
    );
}

#[test]
fn reports_a_table_without_a_definition() {
    let bytes = fixture("sample.mdb");
    let mut reported = false;
    // Blank one table definition page after the other until a table loses its definition
    for page in (3..bytes.len() / PAGE).filter(|p| bytes[p * PAGE] == 2) {
        let mut copy = bytes.clone();
        copy[page * PAGE..(page + 1) * PAGE].fill(0);
        let result = check(copy);
        if result["report"].is_object() && brief(&result).iter().any(|f| f.contains("tables.definitionUnreadable")) {
            reported = true;
        }
    }
    assert!(reported);
}

#[test]
fn reports_a_memo_it_cannot_read() {
    let mut bytes = fixture("cases.mdb");
    let first = find(&bytes, "MARKERMARKER".as_bytes(), 0)
        .or_else(|| {
            find(
                &bytes,
                &"MARKERMARKER"
                    .encode_utf16()
                    .flat_map(u16::to_le_bytes)
                    .collect::<Vec<_>>(),
                0,
            )
        })
        .expect("memo");
    let page = first / PAGE;
    bytes[page * PAGE..(page + 1) * PAGE].fill(0);
    let result = check(bytes);
    assert!(
        brief(&result).contains(&"columns|error|columns.unreadable.title|NOTES|BODY".to_owned()),
        "{:#?}",
        brief(&result)
    );
}

#[test]
fn survives_random_damage() {
    let source = fixture("cases.mdb");
    let mut seed = 7usize;
    let mut random = |limit: usize| {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345) & 0x7fff_ffff;
        (seed >> 7) % limit
    };
    for _ in 0..600 {
        let mut bytes = source.clone();
        for _ in 0..1 + random(200) {
            let at = PAGE + random(bytes.len() - PAGE);
            bytes[at] = random(256) as u8;
        }
        check(bytes);
    }
}

#[test]
fn reads_large_numbers_and_columns_without_a_length() {
    assert!(brief(&check(fixture("calcFieldTestV2010.accdb")))
        .iter()
        .any(|f| f.starts_with("columns|warning|columns.implausible")));
    assert!(check(fixture("bigIntTestV2016.accdb"))["report"].is_object());
}

#[test]
fn names_a_binary_column_whose_value_points_outside_the_row() {
    let mut bytes = fixture("cases.mdb");
    // The offset behind the stored bytes is the end of RAW in the first row
    let at = find(&bytes, &[1, 2, 3, 4, 5], 0).expect("raw") + 5;
    bytes[at..at + 2].fill(0xff);
    let result = check(bytes);
    assert!(brief(&result).contains(&"columns|error|columns.unreadable.title|KEYS|RAW".to_owned()));
}
