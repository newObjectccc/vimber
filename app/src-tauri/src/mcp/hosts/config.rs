//! Edit only the reserved server. Retain comments, ordering, unrelated keys,
//! existing permissions/approvals and the original spelling of other values.
use super::Result;
use jsonc_parser::{
    cst::{CstInputValue, CstObject, CstRootNode},
    ParseOptions,
};
use serde_json::{json, Value};
use std::collections::HashSet;
use toml_edit::{value, DocumentMut, Item, Table};

const NAME: &str = "vim_canvas";

pub(super) fn server(agent: &str, command: &str, home: &str, key: &str) -> Value {
    let env = json!({"VIM_CANVAS_HOME":home,"VIM_CANVAS_MCP_TOKEN":key});
    let mut entry = json!({"command":command,"args":["--mcp"],"env":env});
    match agent {
        "opencode" | "mimo" => {
            return json!({
                "type":"local", "command":[command,"--mcp"], "environment":env, "enabled":true
            })
        }
        "copilot" => {
            entry["type"] = json!("local");
            entry["tools"] = json!(["*"]);
        }
        "devin" => entry["transport"] = json!("stdio"),
        "grok" => entry["enabled"] = json!(true),
        "droid" => {
            entry["type"] = json!("stdio");
            entry["disabled"] = json!(false);
        }
        "claude" | "crush" | "zcode" => entry["type"] = json!("stdio"),
        _ => (),
    }
    entry
}

pub(super) fn token(entry: &Value) -> Option<&str> {
    entry
        .get("env")
        .or_else(|| entry.get("environment"))?
        .get("VIM_CANVAS_MCP_TOKEN")?
        .as_str()
}

fn table(entry: &Value) -> Item {
    let mut server = Table::new();
    server["command"] = value(entry["command"].as_str().unwrap());
    let mut args = toml_edit::Array::new();
    args.push("--mcp");
    server["args"] = value(args);
    if entry["enabled"] == true {
        server["enabled"] = value(true);
    }
    let mut env = Table::new();
    for (key, val) in entry["env"].as_object().unwrap() {
        env[key] = value(val.as_str().unwrap());
    }
    server["env"] = Item::Table(env);
    Item::Table(server)
}

fn input(v: &Value) -> CstInputValue {
    match v {
        Value::Object(obj) => {
            CstInputValue::Object(obj.iter().map(|(k, v)| (k.clone(), input(v))).collect())
        }
        Value::Array(a) => CstInputValue::Array(a.iter().map(input).collect()),
        Value::Bool(b) => (*b).into(),
        Value::String(s) => s.into(),
        _ => unreachable!("only generated stdio server entries are inserted"),
    }
}

fn unique(obj: &CstObject) -> Result<()> {
    let mut keys = HashSet::new();
    for prop in obj.properties() {
        let name = prop
            .name()
            .ok_or("invalid")?
            .decoded_value()
            .map_err(|_| "invalid")?;
        if !keys.insert(name) {
            return Err("invalid");
        }
    }
    Ok(())
}

pub(super) enum Config {
    Json(CstRootNode, CstObject),
    Toml(DocumentMut),
}

impl Config {
    pub(super) fn parse(agent: &str, content: Option<&str>, jsonc: bool) -> Result<Self> {
        if matches!(agent, "codex" | "grok") {
            let mut doc = content
                .unwrap_or("")
                .parse::<DocumentMut>()
                .map_err(|_| "invalid")?;
            if !doc.contains_key("mcp_servers") {
                let mut group = Table::new();
                group.set_implicit(true);
                doc["mcp_servers"] = Item::Table(group);
            }
            if !doc["mcp_servers"].is_table() {
                return Err("invalid");
            }
            return Ok(Self::Toml(doc));
        }
        let options = ParseOptions {
            allow_comments: jsonc,
            allow_trailing_commas: jsonc,
            allow_loose_object_property_names: false,
            allow_missing_commas: false,
            allow_single_quoted_strings: false,
            allow_hexadecimal_numbers: false,
            allow_unary_plus_numbers: false,
            allow_bare_decimal_point_numbers: false,
            allow_non_finite_numbers: false,
            allow_extended_string_escapes: false,
        };
        let root = CstRootNode::parse(content.unwrap_or("{}"), &options).map_err(|_| "invalid")?;
        let mut obj = root.object_value().ok_or("invalid")?;
        unique(&obj)?;
        if agent == "zcode"
            && obj
                .object_value("features")
                .and_then(|f| f.get("mcp"))
                .and_then(|p| p.value()?.to_serde_value())
                == Some(json!(false))
        {
            return Err("policy");
        }
        let group = match agent {
            "opencode" | "mimo" | "crush" | "zcode" => "mcp",
            _ => "mcpServers",
        };
        obj = obj.object_value_or_create(group).ok_or("invalid")?;
        unique(&obj)?;
        if agent == "zcode"
            || (agent == "opencode"
                && obj
                    .object_value("servers")
                    .is_some_and(|v| v.get("type").is_none()))
        {
            obj = obj.object_value_or_create("servers").ok_or("invalid")?;
            unique(&obj)?;
        }
        if let Some(server) = obj.object_value(NAME) {
            unique(&server)?;
            if let Some(env) = server
                .object_value("env")
                .or_else(|| server.object_value("environment"))
            {
                unique(&env)?;
            }
        }
        Ok(Self::Json(root, obj))
    }

    pub(super) fn entry(&self) -> Result<Option<Value>> {
        match self {
            Self::Json(_, obj) => obj
                .get(NAME)
                .map(|p| p.value().and_then(|v| v.to_serde_value()).ok_or("invalid"))
                .transpose(),
            Self::Toml(doc) => {
                let data =
                    toml::from_str::<toml::Table>(&doc.to_string()).map_err(|_| "invalid")?;
                data.get("mcp_servers")
                    .and_then(|group| group.get(NAME))
                    .map(|item| serde_json::to_value(item).map_err(|_| "invalid"))
                    .transpose()
            }
        }
    }

    // Called only with a fresh Vimber-generated entry or for a verified removal.
    pub(super) fn render(self, entry: Option<&Value>) -> String {
        match self {
            Self::Json(root, obj) => {
                if let Some(p) = obj.get(NAME) {
                    p.remove();
                }
                if let Some(v) = entry {
                    obj.append(NAME, input(v));
                }
                root.to_string()
            }
            Self::Toml(mut doc) => {
                let group = doc["mcp_servers"].as_table_mut().unwrap();
                group.remove(NAME);
                if let Some(v) = entry {
                    group.insert(NAME, table(v));
                }
                doc.to_string()
            }
        }
    }
}
