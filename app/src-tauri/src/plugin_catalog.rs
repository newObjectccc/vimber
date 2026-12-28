//! Names reserved for signed drivers remain unavailable to ordinary manifests,
//! even in a core-only build or after removal of a bundled release.
pub(crate) use crate::driver_store::reserved;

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
