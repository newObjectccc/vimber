//! File-level evidence only. Never infer authorship from timestamps, a path
//! in a prompt, a shell command, or a read-only tool. Never return log text.
use super::Target;
use crate::{history, reader};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    path::{Component, Path},
};

#[derive(Default)]
pub(super) struct Edits {
    pub paths: HashSet<String>,
    pub partial: bool,
    pub found: bool,
}

impl Edits {
    pub fn load(target: &Target) -> Self {
        let Some(sid) = target.sid.as_deref() else {
            return Self::default();
        };
        let Some((bytes, partial)) = history::root(&target.agent)
            .and_then(|dir| history::locate(&dir, &target.agent, sid, &target.cwd).ok())
            .and_then(|path| File::open(path).ok())
            .and_then(reader::read_tail)
        else {
            return Self::default();
        };
        Self::parse(target, sid, &bytes, partial)
    }

    fn parse(target: &Target, sid: &str, bytes: &[u8], partial: bool) -> Self {
        let mut log = Log::default();
        for line in bytes.split(|&b| b == b'\n').skip(usize::from(partial)) {
            // Skip large image, terminal and conversation records before
            // allocating a JSON tree. Only structured edit events count.
            let Ok(text) = std::str::from_utf8(line) else { continue };
            let candidate = match target.agent.as_str() {
                "codex" => text.contains("patch_apply_end") || text.contains("custom_tool_call"),
                "grok" => text.contains("tool_call"),
                _ => text.contains("tool_") || text.contains("toolCall") || text.contains("toolResult"),
            };
            if !candidate {
                continue;
            }
            let Ok(row) = serde_json::from_slice::<Value>(line) else {
                continue;
            };
            if reader::hidden(&row) {
                continue;
            }
            match target.agent.as_str() {
                "codex" => log.codex(&row),
                "claude" if row["sessionId"] == sid => log.messages(&row["message"]),
                "droid" | "pi" if row["type"] == "message" => log.messages(&row["message"]),
                "grok" => {
                    if let Some(u) = crate::grok::update(&row, sid) {
                        log.acp(u);
                    }
                }
                _ => {}
            }
        }
        let paths = log
            .edited
            .iter()
            .filter_map(|p| relative(&target.root, &target.cwd, p))
            .collect();
        Self {
            paths,
            partial,
            found: true,
        }
    }
}

// Deleted paths need to match too, so normalize lexically without opening
// paths named in the transcript. Only matches against Git's own list are used.
fn relative(root: &Path, cwd: &Path, raw: &str) -> Option<String> {
    let absolute = cwd.join(raw);
    let mut path = std::path::PathBuf::new();
    for piece in absolute.components() {
        match piece {
            Component::ParentDir if !path.pop() => return None,
            Component::ParentDir | Component::CurDir => {}
            _ => path.push(piece),
        }
    }
    Some(path.strip_prefix(root).ok()?.to_str()?.to_owned())
}

#[derive(Default)]
struct Log {
    pending: HashMap<String, Vec<String>>,
    edited: HashSet<String>,
}

fn patch_paths(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| {
            [
                "*** Add File: ",
                "*** Update File: ",
                "*** Delete File: ",
                "*** Move to: ",
            ]
            .iter()
            .find_map(|key| line.strip_prefix(key))
            .map(String::from)
        })
        .collect()
}

impl Log {
    fn start(&mut self, id: &Value, paths: Vec<String>) {
        if let Some(id) = id.as_str().filter(|id| !id.is_empty()) {
            if !paths.is_empty() {
                self.pending.insert(id.to_string(), paths);
            }
        }
    }

    fn finish(&mut self, id: &Value, success: bool) {
        if let Some(paths) = id.as_str().and_then(|id| self.pending.remove(id)) {
            if success {
                self.edited.extend(paths);
            }
        }
    }

    fn codex(&mut self, row: &Value) {
        let p = &row["payload"];
        match (row["type"].as_str(), p["type"].as_str()) {
            (Some("event_msg"), Some("patch_apply_end")) if p["success"] == true => {
                if let Some(changes) = p["changes"].as_object() {
                    for (path, detail) in changes {
                        self.edited.insert(path.clone());
                        if let Some(dest) = detail["move_path"].as_str() {
                            self.edited.insert(dest.into());
                        }
                    }
                }
            }
            (Some("response_item"), Some("custom_tool_call")) if p["name"] == "apply_patch" => {
                self.start(&p["call_id"], patch_paths(p["input"].as_str().unwrap_or_default()));
            }
            (Some("response_item"), Some("custom_tool_call_output")) => {
                let s = p["output"].as_str().unwrap_or_default();
                let success = s.starts_with("Success. Updated the following files:")
                    || serde_json::from_str::<Value>(s).is_ok_and(|v| v["metadata"]["exit_code"] == 0);
                self.finish(&p["call_id"], success);
            }
            _ => {}
        }
    }

    fn messages(&mut self, message: &Value) {
        if reader::hidden(message) {
            return;
        }
        if message["role"] == "toolResult" {
            self.finish(&message["toolCallId"], message["isError"] == false);
            return;
        }
        for part in message["content"].as_array().into_iter().flatten() {
            if part["type"] == "tool_result" && message["role"] == "user" {
                self.finish(&part["tool_use_id"], part["is_error"] != true);
            }
            if message["role"] != "assistant" || !matches!(part["type"].as_str(), Some("tool_use" | "toolCall")) {
                continue;
            }
            let args = part.get("input").unwrap_or(&part["arguments"]);
            let paths = match part["name"].as_str() {
                Some("Edit" | "Write" | "MultiEdit" | "Create" | "edit" | "write") => args
                    .get("file_path")
                    .unwrap_or(&args["path"])
                    .as_str()
                    .map(String::from)
                    .into_iter()
                    .collect(),
                Some("ApplyPatch") => patch_paths(args["input"].as_str().unwrap_or_default()),
                _ => continue,
            };
            self.start(&part["id"], paths);
        }
    }

    fn acp(&mut self, event: &Value) {
        if !matches!(event["sessionUpdate"].as_str(), Some("tool_call" | "tool_call_update")) {
            return;
        }
        let id = &event["toolCallId"];
        if matches!(event["kind"].as_str(), Some("edit" | "delete" | "move")) {
            let paths = event["locations"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v["path"].as_str().map(String::from))
                .collect();
            self.start(id, paths);
        }
        if matches!(event["status"].as_str(), Some("completed" | "failed")) {
            self.finish(id, event["status"] == "completed");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn paths(agent: &str, rows: Vec<Value>) -> HashSet<String> {
        let t = Target {
            id: "a".into(),
            agent: agent.into(),
            sid: Some("sid".into()),
            cwd: "/ws/sub".into(),
            root: "/ws".into(),
            git_dir: "/ws/.git".into(),
            common: "/ws/.git".into(),
            base: None,
            private_branch: None,
        };
        let data = rows.iter().map(|v| v.to_string()).collect::<Vec<_>>().join("\n");
        Edits::parse(&t, "sid", data.as_bytes(), false).paths
    }
    #[test]
    fn only_successful_session_edits_can_mark_a_file() {
        let codex = paths(
            "codex",
            vec![
                json!({"type":"event_msg","payload":{"type":"patch_apply_end","success":true,
                "changes":{"/ws/old":{"move_path":"/ws/new"},"../../out":{},"./here":{}}}}),
                json!({"type":"event_msg","payload":{"type":"patch_apply_end","success":false,"changes":{"ignored":{}}}}),
                json!({"type":"response_item","payload":{"type":"custom_tool_call","name":"apply_patch","call_id":"q",
                "input":"*** Begin Patch\n*** Update File: src/x\n*** End Patch"}}),
                json!({"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"q",
                "output":"{\"metadata\":{\"exit_code\":0}}"}}),
                json!({"type":"response_item","payload":{"type":"custom_tool_call","name":"apply_patch","call_id":"no",
                "input":"*** Update File: no"}}),
            ],
        );
        assert_eq!(
            codex,
            HashSet::from(["old".into(), "new".into(), "sub/here".into(), "sub/src/x".into()])
        );
        for agent in ["claude", "droid"] {
            let got = paths(
                agent,
                vec![
                    json!({"type":"message","sessionId":"sid","message":{"role":"assistant","content":[
                    {"type":"tool_use","name":"Edit","input":{"file_path":"../edit"},"id":"1"},
                    {"type":"tool_use","name":"Write","input":{"file_path":"failed"},"id":"2"},
                    {"type":"tool_use","name":"Read","input":{"file_path":"read"},"id":"3"}]}}),
                    json!({"type":"message","sessionId":"sid","message":{"role":"user","content":[
                    {"type":"tool_result","tool_use_id":"1"},{"type":"tool_result","tool_use_id":"2","is_error":true},
                    {"type":"tool_result","tool_use_id":"3"}]}}),
                ],
            );
            assert_eq!(got, HashSet::from(["edit".into()]));
        }
        assert_eq!(
            paths(
                "pi",
                vec![
                    json!({"type":"message","message":{"role":"assistant","content":[
                {"type":"toolCall","name":"edit","arguments":{"path":"pi"},"id":"4"}]}}),
                    json!({"type":"message","message":{"role":"toolResult","toolCallId":"4","isError":false}})
                ]
            ),
            HashSet::from(["sub/pi".into()])
        );
        assert_eq!(
            paths(
                "grok",
                vec![
                    json!({"method":"session/update","params":{"sessionId":"sid","update":{
                "sessionUpdate":"tool_call","toolCallId":"ok","kind":"edit","locations":[{"path":"g"}]}}}),
                    json!({"method":"session/update","params":{"sessionId":"sid","update":{
                "sessionUpdate":"tool_call_update","toolCallId":"ok","status":"completed"}}}),
                    json!({"method":"session/update","params":{"sessionId":"other","update":{
                "sessionUpdate":"tool_call","toolCallId":"bad","status":"completed","kind":"edit","locations":[{"path":"no"}]}}})
                ]
            ),
            HashSet::from(["sub/g".into()])
        );
    }
}
