//! Explanations of read errors that the UI can translate.

use serde_json::{json, Value};

use crate::database::{ErrorKind, ReadError};
use crate::message::{message, with};

pub struct Explained {
    pub key: &'static str,
    /// False when the reader cannot handle the file, not that the file is broken.
    pub damage: bool,
}

pub fn explain(error: &ReadError) -> Explained {
    let (key, damage) = match error.kind {
        ErrorKind::PageMissing => ("readError.pageMissing", true),
        ErrorKind::OutOfRange => ("readError.outOfRange", true),
        ErrorKind::PageType => ("readError.pageType", true),
        ErrorKind::Definition => ("readError.definitionPage", true),
        ErrorKind::Version => ("readError.version", false),
        ErrorKind::Password => ("readError.password", false),
        ErrorKind::Encryption => ("readError.encryption", false),
        ErrorKind::Unknown => ("readError.unknown", true),
    };
    Explained { key, damage }
}

/// Explanation plus the original message, for finding details.
pub fn described(error: &ReadError) -> Value {
    with(
        "readError.described",
        json!({ "text": message(explain(error).key), "raw": error.message }),
    )
}

pub fn raw(error: &ReadError) -> Value {
    with("readError.raw", json!({ "text": error.message }))
}
