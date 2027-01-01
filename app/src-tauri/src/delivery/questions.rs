//! Pocket answers a particular question, never a terminal or approval.
//! Only the selected card's normalized form leaves the Mac. Every delivery
//! revalidates its original run, live UI and underlying tool request.
mod log;
mod terminal;
#[cfg(test)]
mod tests;

use super::{observe, stage, DeliveryError, Pane, Recipient};
use crate::{language::text as tr, pocket, poll::Item, App, Core};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, thread, time::Duration};
use tauri::State;

#[derive(Serialize, Clone, Debug)]
struct Choice {
    label: String,
    description: String,
}

#[derive(Serialize, Clone, Debug)]
pub(crate) struct Question {
    title: String,
    choices: Vec<Choice>,
    multi: bool,
    custom: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Form {
    pub(crate) token: String,
    questions: Vec<Question>,
    remaining: usize,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    picks: Vec<usize>,
    #[serde(default)]
    text: String,
}

fn visible(s: &str) -> bool {
    !s.chars().any(|c| {
        c.is_control()
            || matches!(c,
        '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
    })
}

fn field(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?;
    (!s.trim().is_empty() && s.len() <= max && visible(s)).then(|| s.to_owned())
}

#[derive(PartialEq, Copy, Clone)]
enum Agent {
    Async,
    Codex,
    Claude,
    Grok,
}

fn private(raw: &Value) -> bool {
    crate::reader::hidden(raw)
        || [
            "isSecret",
            "is_secret",
            "secret",
            "hidden",
            "sensitive",
            "password",
            "isSensitive",
            "is_sensitive",
            "isPassword",
            "is_password",
        ]
        .iter()
        .any(|key| !raw[*key].is_null() && raw[*key] != false)
}

fn question(raw: &Value, agent: Agent) -> Option<Question> {
    if private(raw) {
        return None;
    }
    let asynchronous = agent == Agent::Async;
    let title = field(&raw[if asynchronous { "title" } else { "question" }], 2048)?;
    let mut choices = vec![];
    let mut labels = HashSet::new();
    if !raw["options"].is_null() {
        let options = raw["options"].as_array()?;
        if options.len() > 9 {
            return None;
        }
        for option in options {
            let label = field(
                if asynchronous {
                    option
                } else {
                    &option["label"]
                },
                512,
            )?;
            if private(option)
                || !labels.insert(label.trim().to_owned())
                || !option["preview"].is_null()
            {
                return None;
            }
            let description = if option["description"].is_null() || option["description"] == "" {
                String::new()
            } else {
                field(&option["description"], 1536)?
            };
            choices.push(Choice { label, description });
        }
    }
    if choices.is_empty() && !asynchronous {
        return None;
    }
    let multi = raw["multiSelect"] == true || raw["multi_select"] == true;
    if multi && !matches!(agent, Agent::Claude | Agent::Grok) {
        return None;
    }
    Some(Question {
        title,
        choices,
        multi,
        custom: true,
    })
}

fn group(v: &Value, agent: Agent) -> Option<Vec<Question>> {
    if private(v) {
        return None;
    }
    let rows = v["questions"].as_array()?;
    if !(1..=8).contains(&rows.len()) {
        return None;
    }
    let mut titles = HashSet::new();
    let questions: Vec<_> = rows
        .iter()
        .map(|row| {
            let q = question(row, agent)?;
            titles.insert(q.title.trim().to_owned()).then_some(q)
        })
        .collect::<Option<_>>()?;
    (serde_json::to_vec(&questions).ok()?.len() <= 24576).then_some(questions)
}

fn changed() -> &'static str {
    tr(
        "The question changed or is in use. Refresh or check your Mac.",
        "问题已变化或正在操作，请刷新或在 Mac 上核对。",
    )
}

fn uncertain() -> DeliveryError {
    DeliveryError::uncertain(tr(
        "Can’t confirm the answer. Check your Mac before retrying.",
        "无法确认答复结果，请先在 Mac 上核对，避免重复提交。",
    ))
}

impl Form {
    fn validate(&self, answers: &[Answer]) -> Result<Vec<String>, &'static str> {
        let invalid = tr("Check your answers and try again.", "请检查答案后重试。");
        if answers.len() != self.questions.len() {
            return Err(invalid);
        }
        self.questions
            .iter()
            .zip(answers)
            .map(|(q, a)| {
                if a.picks.is_empty() {
                    if !q.custom
                        || a.text.trim().is_empty()
                        || a.text.trim() != a.text
                        || a.text.chars().count() > 512
                        || !visible(&a.text)
                    {
                        return Err(invalid);
                    }
                    return Ok(a.text.clone());
                }
                if !a.text.is_empty()
                    || (!q.multi && a.picks.len() != 1)
                    || a.picks.len() > q.choices.len()
                    || a.picks.windows(2).any(|w| w[0] >= w[1])
                {
                    return Err(invalid);
                }
                let labels = a
                    .picks
                    .iter()
                    .map(|&i| {
                        q.choices
                            .get(i)
                            .map(|choice| choice.label.as_str())
                            .ok_or(invalid)
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(labels.join(", "))
            })
            .collect()
    }

    pub(crate) fn claude(event: &Value, token: String) -> Option<Self> {
        if private(event)
            || event["hook_event_name"] != "PermissionRequest"
            || event["tool_name"] != "AskUserQuestion"
            || !event["agent_id"].is_null()
            || !event["calling_session_id"].is_null()
            || event["tool_input"]
                .as_object()?
                .keys()
                .any(|k| !matches!(k.as_str(), "questions" | "metadata"))
        {
            return None;
        }
        let questions = group(&event["tool_input"], Agent::Claude)?;
        Some(Self {
            token,
            remaining: questions.len(),
            questions,
        })
    }

    pub(crate) fn claude_reply(
        &self,
        event: &Value,
        answers: &[Answer],
    ) -> Result<String, &'static str> {
        let values = self.validate(answers)?;
        let answers: std::collections::BTreeMap<_, _> = self
            .questions
            .iter()
            .map(|q| &q.title)
            .zip(values)
            .collect();
        // Reuse the tool input from this exact local socket. A phone can only
        // supply the answers, never the tool name, arguments or a decision.
        let mut input = event["tool_input"].clone();
        input["answers"] = serde_json::json!(answers);
        let output = serde_json::json!({"hookSpecificOutput":{"hookEventName":"PermissionRequest",
            "decision":{"behavior":"allow","updatedInput":input}}});
        Ok(format!("answer:{output}\n"))
    }
}

#[tauri::command(async)]
pub fn pocket_questions(app: State<'_, App>, item: Item) -> Result<Form, String> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    let (_, request) = current(core, &item)?;
    Ok(request.form)
}

#[tauri::command(async)]
pub fn pocket_answer(
    app: State<'_, App>,
    item: Item,
    token: String,
    answers: Vec<Answer>,
) -> Result<(), DeliveryError> {
    let core = app.core()?;
    let _guard = core.monitor.lock().map_err(|e| e.to_string())?;
    if item.agent == "claude" {
        return pocket::permission::answer(&app, core, &item, &token, &answers);
    }
    let (pane, request) = current(core, &item)?;
    if token != request.form.token {
        return Err(changed().into());
    }
    let values = request.form.validate(&answers)?;
    terminal::send(core, &item, pane, &request, &answers, &values)
}

fn recipient(item: &Item, text: String) -> Recipient {
    Recipient {
        id: item.id.clone(),
        agent: item.agent.clone(),
        cwd: item.cwd.clone(),
        sid: item.sid.clone(),
        fresh: false,
        text,
    }
}

fn read(core: &Core, item: &Item) -> Result<Pane, String> {
    // A redraw can straddle the two tmux metadata reads. Take a new
    // snapshot from scratch; no action is retried or taken on a torn read.
    let mut pane = read_once(core, item);
    if pane.is_err() && matches!(item.agent.as_str(), "codex" | "grok") {
        thread::sleep(Duration::from_millis(42));
        pane = read_once(core, item);
    }
    pane
}

fn read_once(core: &Core, item: &Item) -> Result<Pane, String> {
    if !matches!(item.agent.as_str(), "codex" | "grok") {
        return Err(changed().into());
    }
    let r = recipient(item, String::new());
    observe(core, &r, |key, identity| {
        if pocket::binding(core, item)?.key != key {
            return Err(changed().into());
        }
        if item.agent == "grok" {
            let pid = identity
                .split('|')
                .nth(1)
                .and_then(|p| p.parse().ok())
                .ok_or(changed())?;
            crate::grok::live_event(
                pid,
                item.sid.as_deref().ok_or(changed())?,
                std::path::Path::new(&item.cwd),
            )?;
        }
        Ok(None)
    })
}

fn current(core: &Core, item: &Item) -> Result<(Pane, log::Request), String> {
    let pane = read(core, item)?;
    let request = log::request(core, item, &pane).ok_or(changed())?;
    if !terminal::matches(&pane, &request) || !terminal::untouched(core, &pane, &request) {
        return Err(changed().into());
    }
    Ok((pane, request))
}

pub(crate) use log::display_reply;
