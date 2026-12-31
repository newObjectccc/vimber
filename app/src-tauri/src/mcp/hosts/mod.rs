//! Explicit, user-scoped CLI registration. Only this native allowlist chooses
//! the file, executable, arguments and environment. A CLI receives a distinct
//! token. Its plaintext never crosses IPC or enters the desktop grants file.
mod config;
mod files;

use super::broker::{client_key, digest, Broker, Grants, Profile};
use config::Config;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::{Path, PathBuf},
};

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Serialize, Deserialize)]
pub(in crate::mcp) struct Binding {
    // A fresh, non-secret owner for proposals and receipts, including repairs.
    pub(in crate::mcp) id: String,
    pub(in crate::mcp) digest: String,
    // Only remove an unchanged entry at the original location.
    fingerprint: String,
}

pub(super) struct Hosts<'a> {
    user: PathBuf,
    data: &'a Path,
    binary: PathBuf,
    vars: &'a HashMap<String, String>,
    installed: BTreeSet<String>,
}

struct Target {
    path: PathBuf,
    before: Option<String>,
    config: Config,
    state: &'static str,
}

fn fingerprint(path: &Path, entry: &Value) -> String {
    let mut entry = entry.clone();
    entry.sort_all_objects();
    digest(json!([path, entry]).to_string().as_bytes())
}

impl<'a> Hosts<'a> {
    pub(super) fn local(data: &'a Path) -> std::result::Result<Self, String> {
        // Reuse passive discovery. Never run 'mcp add', a shell or a CLI probe.
        let installed = crate::agents::list(data)
            .0
            .into_iter()
            .filter(|a| a.available)
            // agents.json aliases suppress discovery of the same executable.
            // Match the executable, never infer a host from a custom display ID.
            .filter_map(|a| match a.command.first() {
                Some(path) => Path::new(path).file_name()?.to_str().map(str::to_owned),
                None => Some(a.id),
            })
            .collect();
        Ok(Self {
            user: crate::env::home_dir(),
            data,
            binary: std::env::current_exe().map_err(|_| {
                crate::language::text("Check the Vimber app location.", "请检查 Vimber 应用位置。")
            })?,
            vars: crate::env::login_env(),
            installed,
        })
    }

    fn path(&self, id: &str) -> Result<PathBuf> {
        let home = &self.user;
        let dir = |var: &str, default: &str| {
            self.vars
                .get(var)
                .filter(|s| !s.is_empty())
                .map(|s| {
                    s.strip_prefix("~/")
                        .map(|p| home.join(p))
                        .unwrap_or_else(|| PathBuf::from(s))
                })
                .unwrap_or_else(|| home.join(default))
        };
        let xdg = dir("XDG_CONFIG_HOME", ".config");
        let path = match id {
            "codex" => dir("CODEX_HOME", ".codex").join("config.toml"),
            "claude" => {
                let inside = dir("CLAUDE_CONFIG_DIR", ".claude").join(".claude.json");
                if inside.exists()
                    || self
                        .vars
                        .get("CLAUDE_CONFIG_DIR")
                        .is_some_and(|s| !s.is_empty())
                {
                    inside
                } else {
                    home.join(".claude.json")
                }
            }
            "pi" => dir("PI_CODING_AGENT_DIR", ".pi/agent").join("mcp.json"),
            "grok" => dir("GROK_HOME", ".grok").join("config.toml"),
            "droid" => home.join(".factory/mcp.json"),
            "kimi" => dir("KIMI_CODE_HOME", ".kimi-code").join("mcp.json"),
            "copilot" => dir("COPILOT_HOME", ".copilot").join("mcp-config.json"),
            "cursor-agent" => home.join(".cursor/mcp.json"),
            "gemini" => dir("GEMINI_CLI_HOME", "").join(".gemini/settings.json"),
            "qwen" => home.join(".qwen/settings.json"),
            "devin" => xdg.join("devin/mcp_config.json"),
            "crush" => xdg.join("crush/crush.json"),
            "zcode" => dir("ZCODE_STORAGE_DIR", ".zcode").join("cli/config.json"),
            "opencode" | "mimo" => {
                let name = if id == "mimo" { "mimocode" } else { "opencode" };
                let base = xdg.join(name);
                let json = base.join(format!("{name}.json"));
                let jsonc = base.join(format!("{name}.jsonc"));
                if jsonc.exists() {
                    if json.exists() {
                        return Err("ambiguous");
                    }
                    jsonc
                } else {
                    json
                }
            }
            _ => return Err("unsupported"),
        };
        if !path.starts_with(home)
            || path
                .components()
                .any(|p| p == std::path::Component::ParentDir)
            || path.to_str().is_none()
        {
            return Err("unsafe");
        }
        Ok(path)
    }

    fn entry(&self, id: &str, key: &str) -> Result<Value> {
        let command = self.binary.to_str().ok_or("unsafe")?;
        let home = self.data.to_str().ok_or("unsafe")?;
        if !self.binary.is_absolute()
            || !self.data.is_absolute()
            || [command, home].iter().any(|s| {
                s.chars().any(char::is_control)
                    || s.contains('$')
                    || s.contains("{env:")
                    || s.contains("{file:")
            })
        {
            return Err("unsafe");
        }
        Ok(config::server(id, command, home, key))
    }

    fn inspect(&self, profile: &Profile, id: &str) -> Result<Target> {
        let path = self.path(id)?;
        let before = files::read(&self.user, &path)?;
        let config = Config::parse(id, before.as_deref(), comments(id))?;
        let binding = profile.connections.get(id);
        let state = match (config.entry()?, binding) {
            (None, None) => "ready",
            (None, Some(_)) => "missing",
            (Some(entry), None) if config::token(&entry).is_some_and(|k| profile.manual_key(k)) => {
                "manual"
            }
            (Some(entry), Some(b)) if fingerprint(&path, &entry) == b.fingerprint => {
                let key = config::token(&entry).ok_or("conflict")?;
                if digest(key.as_bytes()) != b.digest {
                    return Err("conflict");
                }
                if self.entry(id, key)? == entry {
                    "active"
                } else {
                    "moved"
                }
            }
            _ => "conflict",
        };
        Ok(Target {
            path,
            before,
            config,
            state,
        })
    }

    pub(super) fn list(&self, grants: &Grants, profile: &Profile) -> Vec<Value> {
        let mut ids = self.installed.clone();
        ids.extend(profile.connections.keys().cloned());
        ids.into_iter()
            .map(|id| {
                let owner = grants
                    .profiles
                    .iter()
                    .find(|p| p.connections.contains_key(&id));
                let managed = profile.connections.contains_key(&id);
                let state = if owner.is_some() && !managed {
                    "occupied"
                } else {
                    self.inspect(profile, &id)
                        .map(|s| s.state)
                        .unwrap_or_else(|e| e)
                };
                let path = self.path(&id).ok().and_then(|p| {
                    p.strip_prefix(&self.user)
                        .ok()
                        .map(|s| format!("~/{}", s.display()))
                });
                json!({"id":id,"path":path,"state":state,"managed":managed,
                "installed":self.installed.contains(&id),"owner":owner.map(|p|&p.id)})
            })
            .collect()
    }

    fn write(&self, id: &str, target: Target, entry: Option<&Value>) -> Result<()> {
        let text = target.config.render(entry);
        if Config::parse(id, Some(&text), comments(id))?
            .entry()?
            .as_ref()
            != entry
        {
            return Err("invalid");
        }
        files::replace(&self.user, &target.path, target.before.as_deref(), &text)
    }

    // Detach access first. A CLI may be absent, have moved its config, or the
    // user may have edited the entry. None of that should prevent revocation.
    pub(super) fn cleanup(&self, previous: &Profile, id: &str) -> Result<()> {
        if !previous.connections.contains_key(id) {
            return Err("conflict");
        }
        let target = self.inspect(previous, id)?;
        match target.state {
            "active" | "moved" => self.write(id, target, None),
            "missing" => Ok(()),
            _ => Err("conflict"),
        }
    }

    fn apply(&self, broker: &mut Broker, profile_id: &str, id: &str, enable: bool) -> Result<()> {
        let original = broker.grants().map_err(|_| "storage")?;
        let mut next = original.clone();
        let profile = next
            .profiles
            .iter_mut()
            .find(|p| p.id == profile_id)
            .ok_or("revoked")?;
        if !enable {
            let previous = profile.clone();
            if profile.connections.remove(id).is_none() {
                return Ok(());
            }
            broker.update(next).map_err(|_| "storage")?;
            return self.cleanup(&previous, id).map_err(|_| "retained");
        }
        if original.paused || !self.installed.contains(id) {
            return Err("unavailable");
        }
        if original
            .profiles
            .iter()
            .any(|p| p.id != profile_id && p.connections.contains_key(id))
        {
            return Err("occupied");
        }
        let target = self.inspect(profile, id)?;
        match target.state {
            "active" => return Ok(()),
            "ready" | "missing" | "moved" => (),
            reason => return Err(reason),
        }
        let key = client_key();
        let entry = self.entry(id, &key)?;
        profile.connections.insert(
            id.to_owned(),
            Binding {
                id: uuid::Uuid::new_v4().to_string(),
                digest: digest(key.as_bytes()),
                fingerprint: fingerprint(&target.path, &entry),
            },
        );
        // Register before publication so watchers can immediately connect.
        broker.update(next).map_err(|_| "storage")?;
        if let Err(e) = self.write(id, target, Some(&entry)) {
            broker.update(original).map_err(|_| "storage")?;
            return Err(e);
        }
        Ok(())
    }

    pub(super) fn change(
        &self,
        broker: &mut Broker,
        id: &str,
        changes: BTreeMap<String, bool>,
    ) -> std::result::Result<Value, String> {
        let mut errors = BTreeMap::new();
        for (agent, enabled) in changes {
            if let Err(reason) = self.apply(broker, id, &agent, enabled) {
                errors.insert(agent, reason);
            }
        }
        let grants = broker.grants()?;
        let profile = grants
            .profiles
            .iter()
            .find(|p| p.id == id)
            .ok_or(crate::language::text(
                "Grant no longer available.",
                "授权已失效。",
            ))?;
        Ok(json!({"targets":self.list(&grants,profile),"errors":errors}))
    }
}

fn comments(id: &str) -> bool {
    matches!(
        id,
        "opencode" | "mimo" | "gemini" | "qwen" | "cursor-agent" | "zcode"
    )
}

#[cfg(test)]
mod tests;
