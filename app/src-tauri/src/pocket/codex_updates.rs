//! Codex persists some user-facing updates as tool calls, not chat messages.
//! Only project the message from an acknowledged built-in send. The call,
//! result and surrounding metadata must never go to the phone.
use crate::reader;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    accepted: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    message: String,
}

#[derive(Default)]
pub(super) struct Updates {
    // Pocket reads one bounded session tail newest first, so a receipt must
    // precede its call here. Keep consumed IDs false to ignore replayed pairs.
    receipts: HashMap<String, bool>,
}

impl Updates {
    pub(super) fn take(&mut self, row: &Value) -> Option<String> {
        let item = &row["payload"];
        if row["type"] != "response_item" || reader::hidden(row) || reader::hidden(item) {
            return None;
        }
        let id = item["call_id"].as_str()?;
        if id.is_empty() || id.len() > 256 || !id.bytes().all(|c| c.is_ascii_graphic()) {
            return None;
        }
        match item["type"].as_str()? {
            "function_call_output" => {
                if !item["status"].is_null() && item["status"] != "completed" {
                    return None;
                }
                let output = item["output"].as_str()?;
                if output.len() <= 128 {
                    let receipt: Receipt = serde_json::from_str(output).ok()?;
                    self.receipts
                        .entry(id.to_owned())
                        .or_insert(receipt.accepted);
                }
                None
            }
            "function_call"
                if item["name"] == "send_message_to_user_async"
                    && item["namespace"].is_null()
                    && item["status"] == "completed" =>
            {
                if !std::mem::take(self.receipts.get_mut(id)?) {
                    return None;
                }
                let Update { message } = serde_json::from_str(item["arguments"].as_str()?).ok()?;
                if message.trim().is_empty()
                    || message
                        .chars()
                        .any(|c| c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
                {
                    return None;
                }
                Some(message)
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests;
