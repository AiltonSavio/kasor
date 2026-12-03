//! Shared cases (ADR 0008): one JSON file per program rule, run here and by the SDK's vitest suite
//! (`packages/sdk/test/cases.ts`). Each case's `given` is laid over the file's `defaults`, one level deep.
#![allow(dead_code)]

use serde_json::{Map, Value};

pub struct Case {
    pub name: String,
    pub given: Value,
    pub expect: Value,
}

pub fn read(rule: &str) -> Vec<Case> {
    let path = format!("{}/tests/cases/{rule}.json", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let file: Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"));
    let defaults = file["defaults"].as_object().expect("defaults").clone();
    file["cases"]
        .as_array()
        .expect("cases")
        .iter()
        .map(|c| Case {
            name: c["name"].as_str().expect("name").to_owned(),
            given: Value::Object(laid_over(&defaults, c["given"].as_object().expect("given"))),
            expect: c["expect"].clone(),
        })
        .collect()
}

fn laid_over(defaults: &Map<String, Value>, given: &Map<String, Value>) -> Map<String, Value> {
    let mut out = defaults.clone();
    for (key, value) in given {
        let merged = match (defaults.get(key), value) {
            (Some(Value::Object(under)), Value::Object(over)) => {
                let mut both = under.clone();
                both.extend(over.clone());
                Value::Object(both)
            }
            _ => value.clone(),
        };
        out.insert(key.clone(), merged);
    }
    out
}

/// The number at `path` (keys separated by dots), which must fit `T`.
pub fn int<T: TryFrom<i128>>(v: &Value, path: &str) -> T {
    let found = path.split('.').fold(v, |v, key| &v[key]);
    let n = found
        .as_i64()
        .map(i128::from)
        .or_else(|| found.as_u64().map(i128::from))
        .unwrap_or_else(|| panic!("{path} is not a whole number: {found}"));
    T::try_from(n).unwrap_or_else(|_| panic!("{path} is out of range: {n}"))
}

/// The number at `path`, or `None` for `null`.
pub fn opt_int<T: TryFrom<i128>>(v: &Value, path: &str) -> Option<T> {
    let found = path.split('.').fold(v, |v, key| &v[key]);
    (!found.is_null()).then(|| int(v, path))
}

/// The program's name for an error, as a case expects it.
pub fn error_name(error: &anchor_lang::error::Error) -> String {
    match error {
        anchor_lang::error::Error::AnchorError(e) => e.error_name.clone(),
        anchor_lang::error::Error::ProgramError(e) => format!("{:?}", e.program_error),
    }
}
