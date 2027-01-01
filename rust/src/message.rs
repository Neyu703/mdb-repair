//! Translatable messages and findings in the JSON shape of `src/core/report.ts`. The core never builds sentences.

use serde_json::{json, Map, Value};

pub fn message(key: &str) -> Value {
    json!({ "key": key })
}

pub fn with(key: &str, values: Value) -> Value {
    json!({ "key": key, "values": values })
}

/// Names as a quoted list, at most `max` of them; the rest is only counted.
pub fn quoted<S: AsRef<str>>(names: &[S], max: usize) -> Value {
    let items: Vec<&str> = names.iter().take(max).map(AsRef::as_ref).collect();
    json!({ "items": items, "quoted": true, "more": names.len().saturating_sub(max) })
}

pub fn list(items: Vec<Value>) -> Value {
    json!({ "items": items, "quoted": false, "more": 0 })
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Severity {
    Error,
    Warning,
    Info,
}

impl Severity {
    fn name(self) -> &'static str {
        match self {
            Self::Error => "error",
            Self::Warning => "warning",
            Self::Info => "info",
        }
    }
}

#[derive(Debug)]
pub struct Finding {
    pub severity: Severity,
    check: &'static str,
    key: String,
    values: Option<Value>,
    table: Option<String>,
    column: Option<String>,
}

impl Finding {
    /// A finding is named by a key; its title and detail are the messages `<key>.title` and `<key>.detail`.
    pub fn new(check: &'static str, severity: Severity, key: &str) -> Self {
        Self {
            severity,
            check,
            key: key.to_owned(),
            values: None,
            table: None,
            column: None,
        }
    }

    pub fn values(mut self, values: Value) -> Self {
        self.values = Some(values);
        self
    }

    pub fn table(mut self, table: &str) -> Self {
        self.table = Some(table.to_owned());
        self
    }

    pub fn column(mut self, column: &str) -> Self {
        self.column = Some(column.to_owned());
        self
    }

    /// Position of the check in the fixed order of the checks.
    pub fn check_index(&self) -> usize {
        crate::checks::CHECK_IDS
            .iter()
            .position(|id| *id == self.check)
            .unwrap_or(usize::MAX)
    }

    pub fn into_json(self) -> Value {
        let detail = format!("{}.detail", self.key);
        let mut map = Map::new();
        map.insert("check".into(), self.check.into());
        map.insert("severity".into(), self.severity.name().into());
        map.insert("title".into(), message(&format!("{}.title", self.key)));
        map.insert(
            "detail".into(),
            self.values
                .map_or_else(|| message(&detail), |values| with(&detail, values)),
        );
        if let Some(table) = self.table {
            map.insert("table".into(), table.into());
        }
        if let Some(column) = self.column {
            map.insert("column".into(), column.into());
        }
        Value::Object(map)
    }
}

/// Errors first, then warnings, then infos; stable within a severity.
pub fn sorted(mut findings: Vec<Finding>) -> Vec<Value> {
    findings.sort_by_key(|finding| finding.severity);
    findings.into_iter().map(Finding::into_json).collect()
}
