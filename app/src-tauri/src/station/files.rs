//! Only the app's plugin and feed directories are visible to API v1. Manifests
//! are text, never executables. No arbitrary paths come from the WebView.
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

const EXAMPLE: &str = include_str!("../../../plugins/examples/triage.json");
const FEED: &str = include_str!("../../../plugins/examples/triage.feed.json");
const FEED_ZH: &str = include_str!("../../../plugins/examples/triage.feed.zh-CN.json");
const PERSONAL: &str = include_str!("../../../plugins/examples/personal.json");

pub(crate) use crate::plugin_catalog::{name, view_title};

pub fn dir(home: &Path, sub: &str) -> Result<PathBuf, String> {
    let path = home.join(sub);
    if let Err(e) = fs::DirBuilder::new().mode(0o700).create(&path) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(crate::tr_format!("Can’t create the {sub} folder", "不能创建 {sub} 目录"));
        }
    }
    if !path.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(crate::tr_format!("{sub} must be a regular directory", "{sub} 必须是普通目录"));
    }
    Ok(path)
}

pub(super) use crate::private_store::read;

pub fn feed(home: &Path, source: &str) -> Result<String, String> {
    let id = source.strip_prefix("file.").filter(|s| name(s)).ok_or(crate::language::text("Unknown data source", "未知的数据源"))?;
    read(&dir(home, "feeds")?.join(format!("{id}.json")), 4 * 1024 * 1024)
}

pub struct Lease(fs::File);

impl Drop for Lease {
    fn drop(&mut self) {
        // A process being spawned concurrently can hold a transient duplicate
        // of this descriptor until exec. Release explicitly while we own it.
        let _ = self.0.unlock();
    }
}

pub fn lock(home: &Path, key: &str) -> Result<Lease, String> {
    let path = dir(home, "station-locks")?.join(super::model::digest(key));
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .mode(0o600)
        .open(path)
        .map_err(|_| crate::language::text("Can’t open the Work Station lock", "无法打开工作台锁"))?;
    file.try_lock().map_err(|_| crate::language::text("Wait for the current operation to finish", "正在处理，请等待本次操作完成"))?;
    Ok(Lease(file))
}

pub fn scan(home: &Path) -> Vec<Value> {
    let mut out = Vec::new();
    let entries = dir(home, "plugins").and_then(|p| fs::read_dir(p).map_err(|_| crate::language::text("Can’t read plugins folder", "插件目录不可读").into()));
    match entries {
        Ok(list) => {
            let mut paths: Vec<_> = list
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.extension().is_some_and(|x| x == "json")
                        && !p.file_name().unwrap_or_default().to_string_lossy().starts_with('.')
                })
                .collect();
            paths.sort();
            if paths.len() > 64 {
                out.push(json!({"file":"plugins", "error":crate::language::text("Only the first 64 plugin files were loaded", "仅加载前 64 个插件文件")}));
            }
            for path in paths.iter().take(64) {
                let file = path.file_name().unwrap_or_default().to_string_lossy();
                out.push(match read(path, 65536) {
                    Ok(content) => json!({"file":file, "content":content}),
                    Err(error) => json!({"file":file, "error":error}),
                });
            }
        }
        Err(error) => out.push(json!({"file":"plugins", "error":error})),
    }
    out
}

fn create(path: &Path, text: &str) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .map_err(|_| crate::tr_format!("{} already exists or isn’t writable. Nothing overwritten.", "{} 已存在或不可写，未覆盖", path.display()))?;
    file.write_all(text.as_bytes())
        .map_err(|_| crate::language::text("Write failed. Check disk space.", "写入失败，请检查磁盘空间").into())
}

pub fn install(home: &Path, example: &str) -> Result<(), String> {
    let base = dir(home, "plugins")?;
    match example {
        "personal" => create(&base.join("personal.json"), PERSONAL),
        "triage" => {
            let feed = dir(home, "feeds")?.join("triage.json");
            let file = base.join("triage.json");
            if file.try_exists().unwrap_or(true) {
                return Err(crate::language::text("Example already exists. Nothing overwritten.", "示例已存在，未覆盖").into());
            }
            create(&feed, crate::language::text(FEED, FEED_ZH))?;
            if let Err(e) = create(&file, EXAMPLE) {
                let _ = fs::remove_file(feed);
                return Err(e);
            }
            Ok(())
        }
        _ => Err(crate::language::text("Unknown example", "未知的示例").into()),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct View {
    parent: String,
    id: String,
    title: String,
    key: String,
    // Missing inherits the pinned base. An explicit [] means manual only.
    sources: Option<Vec<String>>,
}

/// The wizard can only generate a versioned task view in plugins/. Both dry
/// run and save serialize the same fields. The UI first checks the candidate
/// against the complete live registry for conflicts and missing dependencies.
pub(super) fn derive(home: &Path, draft: View, save: bool) -> Result<Value, String> {
    let View {
        parent,
        id,
        title,
        key,
        sources,
    } = draft;
    let title = title.trim();
    let (base, version) = parent.split_once('@').ok_or(crate::language::text("Choose a base plugin", "请选择基础插件"))?;
    if !name(base)
        || version.len() > 24
        || !matches!(version.split('.').count(), 2 | 3)
        || !version
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(crate::language::text("Invalid base version", "基础版本无效").into());
    }
    if !name(&id) || crate::plugin_catalog::reserved(&id) || !view_title(title) {
        return Err(crate::language::text("Check the plugin ID and display name", "请检查插件标识和显示名称").into());
    }
    let shortcut = match key.as_bytes() {
        [] => None,
        [k] if k.is_ascii_lowercase() => Some(format!("<Space>{key}")),
        _ => return Err(crate::language::text("Use a single lowercase letter for the shortcut or leave it blank", "快捷键请用单个小写字母，或留空").into()),
    };
    let mut spec = json!({"extends":parent,"id":id,"version":"1.0","command":id,"keys":{"open":shortcut},
        "view":{"title":title}});
    if let Some(sources) = sources {
        let mut seen = std::collections::HashSet::new();
        for source in &sources {
            super::sources::validate(source)?;
            if !seen.insert(source) || sources.len() > 16 {
                return Err(crate::language::text("Remove duplicate sources. Maximum 16.", "请移除重复来源，最多 16 个").into());
            }
        }
        spec["opts"] = json!({"sources":sources});
    }
    let content = serde_json::to_string_pretty(&spec).map_err(|_| crate::language::text("Can’t generate plugin", "无法生成插件"))? + "\n";
    let file = format!("{id}.json");
    if save {
        create(&dir(home, "plugins")?.join(&file), &content)?;
    }
    Ok(json!({"file":file,"content":content}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn derive_previews_exactly_what_is_saved_and_never_overwrites() {
        let home = super::super::test_dir();
        let make = |id: &str| View {
            parent: "work-station@0.1".into(),
            title: "My Focus".into(),
            key: "i".into(),
            id: id.into(),
            sources: Some(vec!["linear.mine".into()]),
        };
        let candidate = derive(&home, make("focus"), false).unwrap();
        assert!(!home.join("plugins/focus.json").exists());
        assert_eq!(candidate, derive(&home, make("focus"), true).unwrap());
        assert_eq!(
            candidate["content"],
            fs::read_to_string(home.join("plugins/focus.json")).unwrap()
        );
        assert!(derive(&home, make("focus"), true).is_err());
        assert!(derive(&home, make("../other"), true).is_err());
        let mut bad = make("other");
        bad.sources = Some(vec!["file.../outside".into()]);
        assert!(derive(&home, bad, true).is_err());
        let mut inherited = make("inherit");
        inherited.sources = None;
        let preview = derive(&home, inherited, false).unwrap();
        let child: Value = serde_json::from_str(preview["content"].as_str().unwrap()).unwrap();
        assert!(child.get("opts").is_none() && child["view"].get("icon").is_none());
        let mut manual = make("manual");
        manual.sources = Some(vec![]);
        let preview = derive(&home, manual, false).unwrap();
        let child: Value = serde_json::from_str(preview["content"].as_str().unwrap()).unwrap();
        assert_eq!(child["opts"]["sources"], json!([]));
        assert_eq!(scan(&home).len(), 1);
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn examples_use_the_selected_language_only_when_created() {
        let home = super::super::test_dir();
        crate::language::set(Some("zh-CN"));
        install(&home, "triage").unwrap();
        crate::language::set(Some("en"));
        assert!(install(&home, "triage").is_err());
        assert_eq!(feed(&home, "file.triage").unwrap(), FEED_ZH);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn examples_do_not_overwrite_or_follow_links() {
        let home = super::super::test_dir();
        assert_eq!(scan(&home).len(), 0);
        install(&home, "triage").unwrap();
        install(&home, "personal").unwrap();
        assert!(install(&home, "triage").is_err());
        assert_eq!(scan(&home).len(), 2);
        assert!(feed(&home, "file.../plugins/personal").is_err());
        assert_eq!(feed(&home, "file.triage").unwrap(), FEED);
        std::os::unix::fs::symlink(home.join("plugins/personal.json"), home.join("feeds/link.json")).unwrap();
        assert!(feed(&home, "file.link").is_err());
        fs::remove_dir_all(home).unwrap();
    }
}
