//! Compares a repaired database with the original, row by row.

use std::collections::hash_map::DefaultHasher;
use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};

use crate::database::{Database, Table};
use crate::rebuild::{field_type, value, FieldType};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Difference {
    pub table: String,
    /// Rows of the original that are not in the result.
    pub missing: usize,
    /// Rows the result has and the original did not show, such as records the engine could still recover.
    pub added: usize,
}

/// Rows the table holds, as far as they can be read.
pub fn row_count(database: &mut Database, name: &str) -> usize {
    if !database.has_table(name) {
        return 0;
    }
    let Ok(table) = database.table(name) else { return 0 };
    let mut rows = 0;
    database.for_each_row(&table, |_, _| {
        rows += 1;
        true
    });
    rows
}

/// Every row as a fingerprint of the named columns, with how often it occurs.
fn fingerprints(database: &mut Database, table: &Table, columns: &[(String, FieldType)]) -> BTreeMap<u64, usize> {
    let at: Vec<Option<usize>> = columns
        .iter()
        .map(|(name, _)| table.columns.iter().position(|c| c.name == *name))
        .collect();
    let mut rows = BTreeMap::new();
    database.for_each_row(table, |cells, _| {
        let mut hasher = DefaultHasher::new();
        for ((_, kind), index) in columns.iter().zip(&at) {
            // The same conversion on both sides, so a changed column type does not count as a changed value
            let stored = index.and_then(|index| value(cells[index].clone(), *kind));
            format!("{stored:?}").hash(&mut hasher);
        }
        *rows.entry(hasher.finish()).or_insert(0) += 1;
        true
    });
    rows
}

/// The tables of `source` whose rows differ in `result`. A table or column the result lacks counts as its rows
/// missing.
pub fn differences(source: &mut Database, result: &mut Database) -> Vec<Difference> {
    let mut found = Vec::new();
    for name in source.table_names() {
        // Notes of an earlier compact, which the next one does not keep
        if name.eq_ignore_ascii_case("MSysCompactError") {
            continue;
        }
        let Ok(original) = source.table(&name) else { continue };
        let columns: Vec<(String, FieldType)> = original
            .columns
            .iter()
            .map(|c| (c.name.clone(), field_type(c.kind, c.length, c.precision, c.scale).0))
            .collect();
        let mut expected = fingerprints(source, &original, &columns);
        let mut added = 0;
        if let Ok(copy) = result.table(&name) {
            for (row, count) in fingerprints(result, &copy, &columns) {
                let left = expected.entry(row).or_insert(0);
                added += count.saturating_sub(*left);
                *left = left.saturating_sub(count);
            }
        }
        let missing = expected.values().sum();
        if missing > 0 || added > 0 {
            found.push(Difference {
                table: name,
                missing,
                added,
            });
        }
    }
    found
}
