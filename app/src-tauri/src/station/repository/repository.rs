//! Resolve opaque selections from the card's repository on each request.
//! A worktree can be outside the workspace, so never accept a path from JS.
use super::{command::read, digest, oid, review::Status, Target, msg_stale};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf};

fn msg_invalid() -> &'static str {
    crate::language::text("Can’t identify worktrees or branches. Check the repository in the terminal.", "无法识别这个仓库的工作树或分支，请在终端核对")
}
fn msg_gone() -> &'static str {
    crate::language::text("Worktree or branch changed. Press w or B to reselect.", "工作树或分支已变化。请按 w 或 B 重新选择")
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Entry {
    pub key: String,
    // An empty name denotes a detached worktree, never a branch argument.
    pub name: String,
    pub head: String,
    pub subject: String,
    pub root: Option<PathBuf>,
    pub current: bool,
    pub locked: bool,
    pub missing: bool,
}

impl Entry {
    pub fn label(&self) -> &str {
        if self.name.is_empty() {
            "(detached)"
        } else {
            &self.name
        }
    }

    pub fn checkout(&self, t: &Target) -> Result<Target, String> {
        let root = self.root.as_deref().ok_or(crate::language::text("Branch has no worktree. View the branch comparison first.", "分支还没有工作树，请先查看分支对比"))?;
        if self.missing || root.canonicalize().as_deref().ok() != Some(root) {
            return Err(msg_gone().into());
        }
        let (top, git_dir, common) = Target::paths(root)?;
        if root != top || common != t.common {
            return Err(crate::language::text("Worktree and session repository differ. Choose again.", "工作树与会话仓库不匹配，请重新选择").into());
        }
        Ok(Target {
            root: top,
            git_dir,
            cwd: root.to_path_buf(),
            base: None,
            private_branch: None,
            ..t.clone()
        })
    }

    pub fn check(&self, status: &Status) -> Result<(), String> {
        if self.label() != status.branch || self.head != status.head {
            return Err(msg_stale().into());
        }
        Ok(())
    }

    fn ahead(&self, t: &Target, main: Option<&str>) -> Option<u64> {
        let main = main?;
        if self.head == main {
            return Some(0);
        }
        if !oid(&self.head) {
            return None;
        }
        read(
            &t.root,
            &["rev-list", "--count", &format!("{main}..{}", self.head), "--"],
        )
        .ok()?
        .trim()
        .parse()
        .ok()
    }

    fn stats(&self, t: &Target, main: Option<&str>) -> Value {
        let mut data = json!({"key":self.key,"head":self.head,"ahead":self.ahead(t, main)});
        if self.root.is_some() {
            let status = self.checkout(t).and_then(|tree| Status::read(&tree));
            match status {
                Ok(s) if self.check(&s).is_ok() => {
                    data["pending"] = json!(s.files.len());
                    data["busy"] = json!(s.busy);
                }
                _ => data["unavailable"] = json!(true),
            }
        }
        data
    }
}

#[derive(Serialize)]
pub(super) struct Inventory {
    pub entries: Vec<Entry>,
    pub main: Option<String>,
}

impl Inventory {
    pub fn read(t: &Target) -> Result<Self, String> {
        let worktrees = read(&t.root, &["worktree", "list", "--porcelain", "-z"])?;
        let refs = read(
            &t.root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(refname)%00%(objectname)%00%(subject)",
                "refs/heads/",
            ],
        )?;
        let mut branches = Vec::new();
        let mut names = HashMap::new();
        let mut main = None;
        for row in refs.lines() {
            let mut fields = row.splitn(3, '\0');
            let name = fields
                .next()
                .and_then(|s| s.strip_prefix("refs/heads/"))
                .ok_or(msg_invalid())?;
            let head = fields.next().filter(|s| oid(s)).ok_or(msg_invalid())?;
            let subject: String = fields.next().ok_or(msg_invalid())?.chars().take(200).collect();
            if name == "main" {
                main = Some(head.to_owned());
            }
            names.insert(name, branches.len());
            branches.push(Entry {
                name: name.into(),
                head: head.into(),
                subject,
                ..Entry::default()
            });
        }
        let mut entries = Vec::new();
        // -z preserves spaces, quotes and line breaks in a checkout path.
        for block in worktrees.split("\0\0").filter(|s| !s.is_empty()) {
            let mut rows = block.split('\0');
            let path = rows
                .next()
                .and_then(|s| s.strip_prefix("worktree "))
                .ok_or(msg_invalid())?;
            let root = PathBuf::from(path);
            let mut bare = false;
            let mut entry = Entry {
                current: root == t.root,
                missing: !root.is_absolute() || !root.is_dir() || path.chars().any(char::is_control),
                root: Some(root),
                ..Entry::default()
            };
            for row in rows {
                let (field, value) = row.split_once(' ').unwrap_or((row, ""));
                match field {
                    "HEAD" if oid(value) => {
                        if !value.bytes().all(|c| c == b'0') {
                            entry.head = value.into();
                        }
                    }
                    "branch" => entry.name = value.strip_prefix("refs/heads/").ok_or(msg_invalid())?.into(),
                    "bare" => bare = true,
                    "locked" => entry.locked = true,
                    "prunable" => entry.missing = true,
                    _ => {}
                }
            }
            if bare {
                continue;
            }
            if let Some(&index) = names.get(entry.name.as_str()) {
                let branch = &branches[index];
                if branch.head != entry.head {
                    return Err(msg_stale().into());
                }
                entry.subject = branch.subject.clone();
            } else if !entry.name.is_empty() && !entry.head.is_empty() {
                return Err(msg_stale().into());
            }
            entries.push(entry);
        }
        entries.sort_by_key(|e| !e.current);
        if !entries.first().is_some_and(|e| e.current) {
            return Err(msg_gone().into());
        }
        for tree in &entries {
            names.remove(tree.name.as_str());
        }
        entries.extend(
            branches
                .into_iter()
                .filter(|b| names.contains_key(b.name.as_str())),
        );
        for entry in &mut entries {
            // A moved branch keeps its key for refresh. Confirmation also
            // includes the exact tip, so a preview cannot authorize a new tip.
            entry.key = digest(
                serde_json::to_vec(&(&t.common, &t.id, &t.cwd, &entry.root, &entry.name))
                    .map_err(|_| msg_invalid())?,
            );
        }
        Ok(Self { entries, main })
    }

    pub fn find(&self, key: Option<&str>) -> Result<&Entry, String> {
        self.entries
            .iter()
            .find(|e| key.map_or(e.current, |id| id == e.key))
            .ok_or_else(|| msg_gone().into())
    }

    pub fn location(&self, t: &Target, entry: &Entry, ahead: Option<u64>) -> Value {
        let session = &self.entries[0];
        json!({
            "key":entry.key,
            "current":entry.current,
            "sessionBranch":session.label(),
            "sessionHead":session.head,
            "trees": self.entries.iter().filter(|e| e.root.is_some()).count(),
            "main": self.main,
            "ahead": ahead.or_else(|| entry.ahead(t, self.main.as_deref())),
        })
    }

    // Only inspect visible rows. Opening a diff or typing in the picker
    // must not run a status or rev-list per branch in a large repository.
    pub fn stats(&self, t: &Target, keys: &[String]) -> Result<Value, String> {
        if keys.len() > 16 {
            return Err(msg_invalid().into());
        }
        let mut results = Vec::new();
        for batch in keys.chunks(4) {
            std::thread::scope(|scope| {
                let jobs: Vec<_> = batch
                    .iter()
                    .filter_map(|key| self.find(Some(key)).ok())
                    .map(|entry| scope.spawn(|| entry.stats(t, self.main.as_deref())))
                    .collect();
                for job in jobs {
                    results.push(job.join().map_err(|_| msg_invalid())?);
                }
                Ok::<_, String>(())
            })?;
        }
        Ok(json!({"main":self.main,"rows":results}))
    }
}
