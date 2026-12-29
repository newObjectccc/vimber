use super::{
    command, digest,
    evidence::Edits,
    oid,
    repository::{Entry, Inventory},
    Scope, Target, msg_stale,
};
use crate::station::git;
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, fs, os::unix::fs::MetadataExt};

fn msg_invalid() -> &'static str {
    crate::language::text("Can’t read Git’s file list. Check repository status in the terminal.", "无法识别 Git 文件列表，请在终端核对仓库状态")
}

#[derive(Default, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(super) struct File {
    pub index: String,
    pub work: String,
    pub old: Option<String>,
    pub conflict: bool,
    pub submodule: bool,
    related: bool,
    committed: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    change: String,
}

impl File {
    pub fn pending(&self) -> bool {
        !self.index.is_empty() || !self.work.is_empty()
    }
    pub fn protected(&self, path: &str) -> bool {
        self.submodule || !git::safe(path) || self.old.as_deref().is_some_and(|p| !git::safe(p))
    }
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Status {
    pub token: String,
    pub branch: String,
    pub head: String,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    pub busy: bool,
    pub files: BTreeMap<String, File>,
    root: String,
    base: String,
    private: bool,
    log_found: bool,
    partial: bool,
    read_only: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    comparison: Option<Comparison>,
}

#[derive(Serialize)]
struct Comparison {
    count: u64,
    log: String,
}

pub(super) fn inspect(
    t: &Target,
    key: Option<&str>,
    scope: Option<Scope>,
    path: Option<&str>,
    token: Option<&str>,
) -> Result<Value, String> {
    let compare = scope == Some(Scope::Compare);
    // Keep the original session review available even if inventory is
    // unsupported or another checkout is being updated concurrently.
    let inventory = if compare || key.is_some() {
        Some(Inventory::read(t)?)
    } else if token.is_none() {
        Inventory::read(t).ok()
    } else {
        None
    };
    let entry = inventory.as_ref().map(|r| r.find(key)).transpose()?;
    let other;
    let mut status;
    let mut target = t;
    if compare {
        let main = inventory
            .as_ref()
            .and_then(|r| r.main.as_deref())
            .ok_or(crate::language::text("No local main branch to compare with", "没有本地 main 分支，无法对比"))?;
        status = Status::compare(t, entry.ok_or(msg_stale())?, main, token.is_none())?;
    } else if let Some(id) = key {
        let tree = entry.ok_or(msg_stale())?;
        if scope == Some(Scope::Session) {
            return Err(crate::language::text("Return to the session folder to view this session’s edits", "请先回到会话目录查看本会话的编辑记录").into());
        }
        other = tree.checkout(t)?;
        target = &other;
        status = Status::read(target)?;
        tree.check(&status)?;
        status.read_only = true;
        status.token = digest(format!("review:{id}:{}", status.token));
    } else {
        status = Status::read(t)?;
        if token.is_none() || scope == Some(Scope::Session) {
            status.relate(t);
        }
    }
    if let Some(previous) = token {
        if previous != status.token {
            return Err(msg_stale().into());
        }
        return status.preview(target, scope.ok_or(msg_stale())?, path.ok_or(msg_stale())?);
    }
    let mut data = json!(status);
    if let (Some(repo), Some(item)) = (&inventory, entry) {
        if item.check(&status).is_ok() {
            data["location"] = repo.location(t, item, status.comparison.as_ref().map(|c| c.count));
        }
    }
    // Avoid a second status scan for the first visible file.
    if let Some(scope) = scope {
        if let Some(selected) = status.preferred(scope, path) {
            if let Ok(patch) = status.preview(target, scope, selected) {
                data["preview"] = json!({"path":selected,"patch":patch});
            }
        }
    }
    Ok(data)
}

fn parse(raw: &str) -> Result<Status, String> {
    // Porcelain v2, NUL-delimited. Paths may contain whitespace, tabs, quotes
    // and even a literal ' -> '. Rename records include a separate old path.
    let mut status = Status::default();
    let mut rows = raw.split_terminator('\0');
    while let Some(row) = rows.next() {
        if let Some(h) = row.strip_prefix("# branch.") {
            if let Some(s) = h.strip_prefix("oid ") {
                if oid(s) {
                    status.head = s.into();
                } else if s != "(initial)" {
                    return Err(msg_invalid().into());
                }
            }
            if let Some(s) = h.strip_prefix("head ") {
                status.branch = s.into();
            }
            if let Some(s) = h.strip_prefix("upstream ") {
                status.upstream = s.into();
            }
            if let Some(s) = h.strip_prefix("ab ") {
                let (a, b) = s.split_once(" -").ok_or(msg_invalid())?;
                status.ahead = a.parse().map_err(|_| msg_invalid())?;
                status.behind = b.parse().map_err(|_| msg_invalid())?;
            }
            continue;
        }
        if row.starts_with("# ") {
            continue;
        }
        if let Some(path) = row.strip_prefix("? ") {
            // A staged deletion followed by a recreated file has two
            // records under the same path. Preserve the deletion too.
            status.files.entry(path.into()).or_default().work = "?".into();
            continue;
        }
        let n = match row.as_bytes().first() {
            Some(b'1') => 9,
            Some(b'2') => 10,
            Some(b'u') => 11,
            _ => return Err(msg_invalid().into()),
        };
        let parts: Vec<_> = row.splitn(n, ' ').collect();
        if parts.len() != n || parts[1].len() != 2 || !parts[1].is_ascii() {
            return Err(msg_invalid().into());
        }
        let xy = parts[1];
        let conflict = parts[0] == "u";
        status.busy |= conflict;
        status.files.insert(
            parts[n - 1].to_string(),
            File {
                index: xy[..1].replace('.', ""),
                work: xy[1..].replace('.', ""),
                old: if n == 10 {
                    Some(rows.next().ok_or(msg_invalid())?.to_owned())
                } else {
                    None
                },
                conflict,
                submodule: parts[2].starts_with('S') || parts[3..6].contains(&"160000"),
                ..Default::default()
            },
        );
    }
    if status.branch.is_empty() {
        return Err(msg_invalid().into());
    }
    Ok(status)
}

#[derive(Serialize)]
pub(super) struct Patch {
    pub text: String,
    pub stamp: String,
    pub hunks: bool,
    pub kind: &'static str,
}

impl Status {
    fn compare(t: &Target, entry: &Entry, main: &str, with_log: bool) -> Result<Self, String> {
        if entry.name == "main" {
            return Err(crate::language::text("Choose a branch to compare with main", "请选择要与 main 对比的分支").into());
        }
        if !oid(&entry.head) {
            return Err(crate::language::text("Branch has no commits to compare yet", "分支还没有提交，暂时无法对比").into());
        }
        let base = command::read(&t.root, &["merge-base", main, &entry.head])
            .map_err(|_| crate::language::text("No merge base with main. Check local commit history.", "没有找到与 main 的共同祖先，请检查本地提交历史"))?;
        let base = base.trim();
        if !oid(base) {
            return Err(msg_invalid().into());
        }
        let range = format!("{main}..{}", entry.head);
        let count = if with_log {
            command::read(&t.root, &["rev-list", "--count", &range, "--"])?
                .trim()
                .parse()
                .map_err(|_| msg_invalid())?
        } else {
            0
        };
        let log = if count > 0 {
            command::read(&t.root, &["log", "-10", "--format=%h %s", &range, "--"]).unwrap_or_default()
        } else {
            String::new()
        };
        // Diff two immutable commits. Neither the index nor untracked
        // files can affect this list, including when the branch is checked out.
        let raw = command::read(
            &t.root,
            &[
                "diff",
                "--raw",
                "--no-ext-diff",
                "--no-textconv",
                "--no-relative",
                "--no-abbrev",
                "--find-renames=50%",
                "--ignore-submodules=none",
                "-z",
                base,
                &entry.head,
                "--",
            ],
        )?;
        let mut files = BTreeMap::new();
        let mut rows = raw.split_terminator('\0');
        while let Some(header) = rows.next() {
            let parts: Vec<_> = header.strip_prefix(':').ok_or(msg_invalid())?.split(' ').collect();
            let [before, after, _, _, status] = parts[..] else {
                return Err(msg_invalid().into());
            };
            let change = status.get(..1).ok_or(msg_invalid())?;
            let old = if matches!(change, "R" | "C") {
                Some(rows.next().ok_or(msg_invalid())?.into())
            } else {
                None
            };
            let path = rows.next().ok_or(msg_invalid())?;
            files.insert(
                path.to_owned(),
                File {
                    old,
                    change: change.into(),
                    committed: true,
                    submodule: before == "160000" || after == "160000",
                    ..File::default()
                },
            );
            if files.len() > 12000 {
                return Err(crate::language::text("Over 12,000 files. Compare branches in the terminal.", "超过 12,000 个文件，请在终端核对分支差异").into());
            }
        }
        Ok(Self {
            token: digest(format!("compare:{}:{main}:{base}:{}", entry.key, entry.head)),
            root: entry
                .root
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
            branch: entry.label().into(),
            head: entry.head.clone(),
            base: base.into(),
            files,
            read_only: true,
            comparison: Some(Comparison { count, log }),
            ..Self::default()
        })
    }

    pub fn read(t: &Target) -> Result<Self, String> {
        let raw = command::read(
            &t.root,
            &[
                "status",
                "--porcelain=v2",
                "--branch",
                "-z",
                "--untracked-files=all",
                "--find-renames=50%",
                "--ignore-submodules=none",
                "--ahead-behind",
            ],
        )?;
        let mut s = parse(&raw)?;
        if s.files.len() > 12000 {
            return Err(crate::language::text("Over 12,000 files. Exclude build outputs in .gitignore first.", "文件超过 12,000 个，请先在 .gitignore 中排除构建产物").into());
        }
        let dir = &t.git_dir;
        let meta = dir.metadata().map_err(|_| msg_invalid())?;
        s.busy |= [
            "MERGE_HEAD",
            "rebase-apply",
            "rebase-merge",
            "CHERRY_PICK_HEAD",
            "REVERT_HEAD",
            "sequencer",
            "BISECT_LOG",
        ]
        .iter()
        .any(|name| dir.join(name).exists());
        s.root = t.root.display().to_string();
        // Full index blob ids are in the status records, even for a partial
        // stage. Worktree content is verified separately against the patch.
        s.token = digest(
            serde_json::to_vec(&(
                &t.id,
                &t.agent,
                &t.sid,
                &t.cwd,
                &t.base,
                &s.root,
                meta.dev(),
                meta.ino(),
                s.busy,
                raw,
            ))
            .map_err(|_| msg_invalid())?,
        );
        Ok(s)
    }

    pub fn relate(&mut self, t: &Target) {
        let edits = Edits::load(t);
        self.log_found = edits.found;
        self.partial = edits.partial;
        self.private = t.private_branch.as_ref() == Some(&self.branch);
        for (path, file) in &mut self.files {
            file.related =
                edits.paths.contains(path) || file.old.as_ref().is_some_and(|p| edits.paths.contains(p));
        }
        // Only show a range if the original base still belongs to this
        // history. Never invent it from commit timestamps or HEAD~1.
        let Some(base) = t.base.as_deref() else { return };
        if base == self.head {
            self.base = base.into();
            return;
        }
        if self.head.is_empty()
            || (!self.private && edits.paths.is_empty())
            || command::read(&t.root, &["merge-base", "--is-ancestor", base, &self.head]).is_err()
        {
            return;
        }
        let Ok(new) = command::read(
            &t.root,
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--no-renames",
                "--name-only",
                "-z",
                base,
                &self.head,
                "--",
            ],
        ) else {
            return;
        };
        self.base = base.into();
        for name in new.split_terminator('\0') {
            if self.private || edits.paths.contains(name) {
                let file = self.files.entry(name.to_string()).or_default();
                file.committed = true;
                file.related |= edits.paths.contains(name);
            }
        }
    }

    pub fn preferred(&self, scope: Scope, requested: Option<&str>) -> Option<&str> {
        self.files
            .iter()
            .filter(|(_, f)| match scope {
                Scope::Work => f.pending(),
                Scope::Session => f.related || self.private,
                Scope::Staged => !f.index.is_empty(),
                Scope::Compare => !f.change.is_empty(),
            })
            .min_by_key(|(name, f)| (Some(name.as_str()) != requested, !f.related))
            .map(|(name, _)| name.as_str())
    }

    pub fn preview(&self, t: &Target, scope: Scope, path: &str) -> Result<Value, String> {
        let mut result = json!(self.patch(t, scope, path)?);
        let f = &self.files[path];
        let layers = scope == Scope::Work || scope == Scope::Session && self.base.is_empty();
        if layers && !f.index.is_empty() && !f.work.is_empty() && !f.conflict && !f.protected(path) {
            // The two layers can cancel each other out. Keep them distinct,
            // including their independent stamps and hunk numbering.
            result["cached"] = json!(self.patch(t, Scope::Staged, path)?);
        }
        Ok(result)
    }

    pub fn patch(&self, t: &Target, scope: Scope, path: &str) -> Result<Patch, String> {
        let file = self.files.get(path).ok_or(msg_stale())?;
        let staged = scope == Scope::Staged || scope == Scope::Work && file.work.is_empty();
        let range = scope == Scope::Session && !self.base.is_empty();
        let compare = scope == Scope::Compare;
        if compare != self.comparison.is_some() {
            return Err(msg_stale().into());
        }
        if (scope == Scope::Session && !self.private && !file.related)
            || (scope == Scope::Staged && file.index.is_empty())
            || (scope == Scope::Work && !file.pending())
        {
            return Err(msg_stale().into());
        }
        if file.protected(path) {
            return Ok(Patch {
                text: String::new(),
                stamp: String::new(),
                hunks: false,
                kind: if file.submodule { "submodule" } else { "protected" },
            });
        }
        let extra = file.work == "?" && !staged;
        let mut args = vec![
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--full-index",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--unified=4",
            "--no-relative",
            "--no-indent-heuristic",
            "--output-indicator-new=+",
            "--output-indicator-old=-",
            "--output-indicator-context= ",
        ];
        let mut kind = "work";
        if extra {
            // Only the Git-listed, in-tree regular file is previewed. Don't
            // walk through a newly substituted symlink to a different root.
            let full = t.root.join(path);
            let m = fs::symlink_metadata(&full).map_err(|_| msg_stale())?;
            if !m.is_file() || full.canonicalize().as_ref().ok() != Some(&full) {
                return Err(crate::language::text("Untracked link or special file. Check in the terminal.", "未跟踪的链接或特殊文件，请在终端核对").into());
            }
            if m.len() > command::MAX_PATCH as u64 {
                return Err(command::msg_too_large().into());
            }
            args.extend(["--no-index", "--", "/dev/null", path]);
            kind = "new";
        } else {
            args.push("--find-renames=50%");
            if compare {
                args.extend(["--ignore-submodules=none", &self.base, &self.head]);
                kind = "compare";
            } else if range {
                args.push(&self.base);
                kind = "range";
            } else if staged || (scope == Scope::Session && file.work.is_empty()) {
                args.push("--cached");
                kind = "staged";
            } else if !file.index.is_empty() {
                kind = "partial";
            }
            args.extend(["--", path]);
            if kind == "staged" || range || compare {
                if let Some(old) = file.old.as_deref() {
                    args.push(old);
                }
            }
        }
        let text = command::patch(&t.root, &args, extra)?;
        let hunks = !self.read_only
            && !file.conflict
            && !range
            && file.old.is_none()
            && (if kind == "staged" { &file.index } else { &file.work }) == "M"
            && text.starts_with("diff --git ")
            && text.contains("\n@@ ")
            && !text.contains("\nold mode ")
            && !text.contains("\ndiff --git ");
        let stamp = digest(format!("{:?}\0{path}\0{text}", scope));
        Ok(Patch {
            text,
            stamp,
            hunks,
            kind,
        })
    }
}
