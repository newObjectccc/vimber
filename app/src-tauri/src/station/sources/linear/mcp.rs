//! Minimal streamable HTTP client for the official read tools. No tool
//! execution, callbacks, resources or links are delegated to the WebView.
use super::{http_error, Http};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read};

const NETWORK: &str = "连接 Linear 超时或网络不可用，已保留上次同步结果";
const INVALID: &str = "Linear 回复不完整，已保留上次同步结果";
pub(super) const AUTH: &str = "Linear 授权已过期，请重新连接";
const MAX: u64 = 8 * 1024 * 1024;

pub(super) struct Session<'a> {
    http: &'a Http,
    bearer: String,
    id: Option<String>,
    protocol: Option<String>,
    counter: u32,
}

fn response(v: Value, id: u32) -> Result<Value, String> {
    if v["id"] != id || v["jsonrpc"] != "2.0" || !v["result"].is_object() {
        return Err(INVALID.into());
    }
    Ok(v["result"].clone())
}

fn event_stream(input: impl Read, id: u32) -> Result<Value, String> {
    let mut data = String::new();
    for line in BufReader::new(input.take(MAX)).lines() {
        let line = line.map_err(|_| NETWORK)?;
        if let Some(part) = line.strip_prefix("data:") {
            data.push_str(part.trim_start());
            data.push('\n');
        } else if line.is_empty() && !data.is_empty() {
            let v: Value = serde_json::from_str(&data).map_err(|_| INVALID)?;
            if v["id"] == id {
                return response(v, id);
            }
            data.clear();
        }
    }
    response(serde_json::from_str(&data).map_err(|_| INVALID)?, id)
}

impl<'a> Session<'a> {
    pub fn connect(http: &'a Http, access: &str) -> Result<Self, String> {
        let mut rpc = Self {
            http,
            bearer: format!("Bearer {access}"),
            id: None,
            protocol: None,
            counter: 0,
        };
        let init = rpc.request(
            "initialize",
            json!({"protocolVersion":"2025-06-18","capabilities":{},
            "clientInfo":{"name":"Vimber","version":env!("CARGO_PKG_VERSION")}}),
        )?;
        let version = init["protocolVersion"].as_str().ok_or(INVALID)?;
        if !matches!(version, "2025-11-25" | "2025-06-18" | "2025-03-26") {
            return Err("Linear MCP 协议版本不兼容".into());
        }
        rpc.protocol = Some(version.into());
        rpc.request("notifications/initialized", json!({}))?;
        Ok(rpc)
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let notification = method == "notifications/initialized";
        let mut body = json!({"jsonrpc":"2.0","method":method,"params":params});
        self.counter += 1;
        if !notification {
            body["id"] = json!(self.counter);
        }
        let mut req = self
            .http
            .agent
            .post(self.http.resource())
            .header("Authorization", &self.bearer)
            .header("Accept", "application/json, text/event-stream");
        if let Some(sid) = &self.id {
            req = req.header("Mcp-Session-Id", sid);
        }
        if let Some(ver) = &self.protocol {
            req = req.header("MCP-Protocol-Version", ver);
        }
        let mut res = req.send_json(body).map_err(|_| NETWORK)?;
        if !res.status().is_success() {
            return Err(http_error(res.status().as_u16(), INVALID));
        }
        if method == "initialize" {
            self.id = res
                .headers()
                .get("mcp-session-id")
                .and_then(|h| h.to_str().ok())
                .map(str::to_owned);
        }
        if notification {
            return Ok(Value::Null);
        }
        if res
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|s| s.starts_with("text/event-stream"))
        {
            return event_stream(res.body_mut().as_reader(), self.counter);
        }
        response(
            res.body_mut()
                .with_config()
                .limit(MAX)
                .read_json()
                .map_err(|_| INVALID)?,
            self.counter,
        )
    }

    pub fn tools(&mut self) -> Result<Vec<String>, String> {
        let mut names = vec![];
        let mut params = json!({});
        for _ in 0..8 {
            let v = self.request("tools/list", params)?;
            for t in v["tools"].as_array().ok_or(INVALID)? {
                if let Some(name) = t["name"].as_str() {
                    names.push(name.to_owned());
                }
            }
            let Some(next) = v["nextCursor"].as_str().filter(|s| !s.is_empty()) else {
                return Ok(names);
            };
            params = json!({"cursor":next});
        }
        Err(INVALID.into())
    }

    pub fn call(&mut self, name: &str, args: Value) -> Result<Value, String> {
        let op = name.replace('_', "").to_ascii_lowercase();
        if !matches!(
            op.as_str(),
            "getcurrentuser"
                | "getuser"
                | "listissues"
                | "getissue"
                | "queryissueactivity"
                | "retrieveentities"
                | "listcomments"
        ) {
            return Err("只支持读取 Linear Issue".into());
        }
        let mut v = self.request("tools/call", json!({"name":name,"arguments":args}))?;
        if v["isError"] == true {
            return Err("无法读取 Linear，请检查工作区权限后重试".into());
        }
        if let Some(structured) = v.get_mut("structuredContent").filter(|v| v.is_object() || v.is_array()) {
            return Ok(structured.take());
        }
        let parts = v["content"].as_array().ok_or(INVALID)?;
        let mut rows = vec![];
        for part in parts {
            if part["type"] == "text" {
                let data: Value = serde_json::from_str(part["text"].as_str().ok_or(INVALID)?).map_err(|_| INVALID)?;
                rows.push(data);
            }
        }
        match rows.len() {
            0 => Err(INVALID.into()),
            1 => Ok(rows.pop().unwrap()),
            _ => Ok(Value::Array(rows)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_the_rpc_id_in_sse_and_skips_progress() {
        let body=b": hi\r\n\r\ndata: {\"method\":\"notifications/message\"}\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\ndata: \"result\":{\"items\":[3]}}\n\n";
        assert_eq!(event_stream(body.as_slice(), 2).unwrap()["items"][0], 3);
        assert!(event_stream(body.as_slice(), 1).is_err());
    }
}
