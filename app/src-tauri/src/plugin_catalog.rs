//! Explicit whitelist of trusted, shipped manifests. External packages are
//! discovered at runtime and never added to this list.
use serde_json::{json, Value};

const SHIPPED: &[(&str, &str)] = &[
    (
        "work-station.json",
        include_str!("../../plugins/work-station.json"),
    ),
    ("codediff.json", include_str!("../../plugins/codediff.json")),
];

pub(crate) fn reserved(id: &str) -> bool {
    SHIPPED
        .iter()
        .any(|(name, _)| name.strip_suffix(".json") == Some(id))
}

pub(crate) fn bundled() -> Vec<Value> {
    SHIPPED
        .iter()
        .map(|(file, content)| json!({"file":file, "builtin":true, "content":content}))
        .collect()
}

pub(crate) fn name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 40
        && s.as_bytes()[0].is_ascii_lowercase()
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub(crate) fn view_title(title: &str) -> bool {
    !title.trim().is_empty()
        && title.encode_utf16().count() <= 36
        && !title
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
}
