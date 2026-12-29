//! UI language belongs to the desktop profile. A session, project or CLI
//! never changes it. Tests use thread-local state so both locales can run
//! concurrently without changing a different test's messages.
use serde_json::Value;
#[cfg(not(test))]
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(not(test))]
static CHINESE: AtomicBool = AtomicBool::new(false);
#[cfg(test)]
thread_local! { static CHINESE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }

pub(crate) fn restore(state: Option<&Value>) {
    set(state.and_then(|v| v["language"].as_str()));
}

pub(crate) fn set(language: Option<&str>) {
    let zh = language == Some("zh-CN");
    #[cfg(not(test))]
    CHINESE.store(zh, Ordering::Relaxed);
    #[cfg(test)]
    CHINESE.set(zh);
}

pub(crate) fn chinese() -> bool {
    #[cfg(not(test))]
    return CHINESE.load(Ordering::Relaxed);
    #[cfg(test)]
    return CHINESE.get();
}

pub(crate) fn text(en: &'static str, zh: &'static str) -> &'static str {
    if chinese() {
        zh
    } else {
        en
    }
}

// Literal templates keep format arguments type-checked in both languages.
// Only the selected arm evaluates its arguments.
#[macro_export]
macro_rules! tr_format {
    ($en:literal, $zh:literal $($args:tt)*) => {{
        if $crate::language::chinese() {
            format!($zh $($args)*)
        } else {
            format!($en $($args)*)
        }
    }};
}

#[test]
fn only_explicit_chinese_overrides_english() {
    let value = "会话 {0}";
    for pref in [None, Some("en"), Some("other"), Some("zh-CN"), None] {
        set(pref);
        let zh = pref == Some("zh-CN");
        assert_eq!(text("Project", "项目"), if zh { "项目" } else { "Project" });
        assert_eq!(
            crate::tr_format!("File {value}", "文件 {value}"),
            if zh {
                "文件 会话 {0}"
            } else {
                "File 会话 {0}"
            }
        );
    }
}
