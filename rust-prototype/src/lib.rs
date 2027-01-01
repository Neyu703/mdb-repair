//! Reads every row of every user table inside Rust and hands back only the totals.

use jetdb::{read_catalog, read_table_def, read_table_rows, FileError, ObjectType, PageReader};
use wasm_bindgen::prelude::*;

pub struct Totals {
    pub tables: u32,
    pub rows: u32,
    pub header_rows: u32,
    pub skipped: u32,
    pub unreadable_tables: u32,
}

/// One table at a time, so only one table's rows are in memory.
pub fn scan(bytes: Vec<u8>) -> Result<Totals, FileError> {
    let mut reader = PageReader::open_reader(std::io::Cursor::new(bytes))?;
    let catalog = read_catalog(&mut reader)?;
    let mut totals = Totals { tables: 0, rows: 0, header_rows: 0, skipped: 0, unreadable_tables: 0 };
    for entry in catalog.iter().filter(|e| e.object_type == ObjectType::Table && e.flags & 0x8000_0002 == 0) {
        totals.tables += 1;
        let result = read_table_def(&mut reader, &entry.name, entry.table_page).and_then(|def| {
            let read = read_table_rows(&mut reader, &def)?;
            Ok((def.num_rows, read.rows.len(), read.skipped_rows))
        });
        match result {
            Ok((header, rows, skipped)) => {
                totals.header_rows += header;
                totals.rows += rows as u32;
                totals.skipped += skipped as u32;
            }
            Err(_) => totals.unreadable_tables += 1,
        }
    }
    Ok(totals)
}

#[wasm_bindgen(js_name = scan)]
pub fn scan_js(bytes: Vec<u8>) -> Result<String, String> {
    let t = scan(bytes).map_err(|e| e.to_string())?;
    Ok(format!(
        r#"{{"tables":{},"rows":{},"headerRows":{},"skipped":{},"unreadableTables":{}}}"#,
        t.tables, t.rows, t.header_rows, t.skipped, t.unreadable_tables
    ))
}
