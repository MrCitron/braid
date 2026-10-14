//! User-facing errors are returned to the UI as `i18n:<key>` or `i18n:<key>:<json args>` so that
//! the frontend can translate them. Technical errors (git, GitLab, I/O) stay plain English text.

use serde_json::Value;

pub fn coded(key: &str) -> String {
    format!("i18n:{key}")
}

pub fn coded_with(key: &str, args: Value) -> String {
    format!("i18n:{key}:{args}")
}
