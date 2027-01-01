//! The functions the worker calls. Arguments and results mirror `src/core/report.ts`.

use js_sys::{Function, Object, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;

use crate::checks::Options;
use crate::database::Database;
use crate::diagnosis;
use crate::export::{export, Request};

fn set(target: &Object, key: &str, value: &JsValue) {
    // Setting a property of a fresh object cannot fail
    let _ = Reflect::set(target, &JsValue::from_str(key), value);
}

/// `enabled` is in the order of the checks. Returns the `WorkerResult` as JSON.
#[wasm_bindgen]
pub fn diagnose(
    bytes: Vec<u8>,
    enabled: Vec<u8>,
    row_limit: u32,
    password: Option<String>,
    on_progress: &Function,
) -> String {
    let options = Options {
        enabled: std::array::from_fn(|index| enabled.get(index).is_some_and(|flag| *flag != 0)),
        row_limit: row_limit as usize,
    };
    diagnosis::diagnose(bytes, options, password.as_deref(), |done, total, table| {
        let _ = on_progress.call3(
            &JsValue::NULL,
            &(done as u32).into(),
            &(total as u32).into(),
            &table.into(),
        );
    })
    .to_string()
}

/// Returns `{ tables: <JSON>, download: { name, type, data } | null }`.
#[wasm_bindgen(js_name = exportRows)]
pub fn export_rows(
    bytes: Vec<u8>,
    file_name: String,
    tables: Vec<String>,
    zip: bool,
    delimiter: char,
    password: Option<String>,
) -> Result<Object, String> {
    let mut database = Database::open(bytes, password.as_deref()).map_err(|error| error.message)?;
    let request = Request {
        file_name,
        tables,
        zip,
        delimiter,
    };
    let exported = export(&mut database, &request).map_err(|error| error.to_string())?;
    let result = Object::new();
    set(
        &result,
        "tables",
        &serde_json::Value::from(exported.tables).to_string().into(),
    );
    let download = exported.download.map_or(JsValue::NULL, |download| {
        let object = Object::new();
        set(&object, "name", &download.name.into());
        set(&object, "type", &download.kind.into());
        set(&object, "data", &Uint8Array::from(download.data.as_slice()).into());
        object.into()
    });
    set(&result, "download", &download);
    Ok(result)
}
