//! The only inputs to the routing table are explicit envelopes from a bound
//! session. No natural-language classification, process exit or repository state.
use super::{poll, Leg};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Role {
    Work,
    Check,
}

impl Role {
    pub fn name(self) -> &'static str {
        match self {
            Self::Work => "work",
            Self::Check => "check",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Work => crate::language::text("Implementation", "执行"),
            Self::Check => crate::language::text("Review", "验收"),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Stage {
    Waiting,
    Queued,
    Sending,
    Uncertain,
    Missing,
    Blocked,
    Passed,
    Exhausted,
    Stopped,
}

impl Stage {
    pub fn ended(self) -> bool {
        matches!(self, Self::Passed | Self::Exhausted | Self::Stopped)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "UPPERCASE")]
pub(super) enum Signal {
    Ready,
    Rework,
    Pass,
    Blocked,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Report {
    pub ticket: String,
    pub role: Role,
    pub round: u8,
    pub signal: Signal,
    pub at: u64,
    pub brief: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Recovery {
    pub role: Role,
    pub text: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Flow {
    pub role: Role,
    pub round: u8,
    pub max_rounds: u8,
    pub stage: Stage,
    pub ticket: String,
    pub note: String,
    pub reports: Vec<Report>,
    #[serde(default)]
    pub waiting_since: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recovery: Option<Recovery>,
    // Distinguish the listener's opening acknowledgement and a previous
    // round from a new completed reply that lacks its routing line.
    pub baseline: Option<u64>,
    #[serde(default)]
    pub clarification: bool,
}

pub(super) fn ticket() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..16].to_owned()
}

pub(super) fn valid_ticket(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(super) fn default_limit() -> u8 {
    3
}

impl Flow {
    pub fn new(max_rounds: u8) -> Result<Self, String> {
        if !(1..=9).contains(&max_rounds) {
            return Err(crate::language::text("Choose 1–9 review rounds", "验收轮数应在 1 到 9 之间").into());
        }
        Ok(Self {
            role: Role::Work,
            round: 1,
            max_rounds,
            stage: Stage::Waiting,
            ticket: ticket(),
            reports: vec![],
            waiting_since: poll::now_ms(),
            recovery: None,
            baseline: None,
            note: String::new(),
            clarification: false,
        })
    }

    pub fn offer(&mut self, role: Role, text: String) {
        self.recovery = Some(Recovery { role, text });
    }

    pub fn leg<'a>(&self, work: &'a Leg, check: &'a Leg) -> &'a Leg {
        match self.role {
            Role::Work => work,
            Role::Check => check,
        }
    }

    pub fn parse<'a>(&self, reply: &'a str) -> Option<(Signal, &'a str)> {
        use Signal::*;
        if !matches!(
            self.stage,
            Stage::Waiting | Stage::Uncertain | Stage::Missing
        ) {
            return None;
        }
        let reply = reply.trim_end();
        let (body, line) = reply.rsplit_once('\n').unwrap_or(("", reply));
        // Reject quoted examples, multiple status lines and stale round IDs.
        if body.lines().any(|s| s.trim_start().starts_with("VIMBER ")) {
            return None;
        }
        let (key, code) = line.strip_prefix("VIMBER ")?.split_once(' ')?;
        if key != self.ticket {
            return None;
        }
        let signal = match (self.role, code) {
            (Role::Work, "READY") => Ready,
            (Role::Check, "REWORK") => Rework,
            (Role::Check, "PASS") => Pass,
            (_, "BLOCKED") => Blocked,
            _ => return None,
        };
        Some((signal, body.trim()))
    }

    fn queue(&mut self, to: Role) {
        self.role = to;
        self.ticket = ticket();
        self.stage = Stage::Queued;
        self.baseline = None;
        self.recovery = None;
        self.note.clear();
    }

    // Caller stores the full report privately under the current ticket first.
    pub fn receive(&mut self, signal: Signal, body: &str) {
        self.reports.push(Report {
            role: self.role,
            round: self.round,
            ticket: self.ticket.clone(),
            signal,
            at: poll::now_ms(),
            brief: body.chars().take(240).collect(),
        });
        // Repeated external blockers must not grow every UI snapshot forever.
        if self.reports.len() > 36 {
            // At most 18 delivery/decision reports exist. Retain every one.
            if let Some(old) = self
                .reports
                .iter()
                .position(|r| r.signal == Signal::Blocked)
            {
                self.reports.remove(old);
            }
        }
        self.note.clear();
        self.clarification = false;
        self.recovery = None;
        match signal {
            Signal::Ready => self.queue(Role::Check),
            Signal::Rework if self.round < self.max_rounds => {
                self.round += 1;
                self.queue(Role::Work);
            }
            Signal::Rework => self.stage = Stage::Exhausted,
            Signal::Pass => self.stage = Stage::Passed,
            Signal::Blocked => self.stage = Stage::Blocked,
        }
    }

    pub fn incomplete(&mut self, position: u64) {
        if self.stage == Stage::Waiting && self.baseline != Some(position) {
            self.stage = Stage::Missing;
            self.recovery = None;
            self.note = crate::tr_format!(
                "The {} reply lacks this round’s handoff marker. Ask the original agent to supply it.", "{}回复缺少本轮交接标记，可请原 Agent 补充",
                self.role.label()
            );
        }
    }

    pub fn resume(&mut self) -> Result<(), String> {
        if !matches!(self.stage, Stage::Blocked | Stage::Missing) {
            return Err(crate::language::text("This step changed. Check the latest progress.", "这一步已变化，请查看最新进度").into());
        }
        self.clarification = self.stage == Stage::Missing;
        self.queue(self.role);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(f: &mut Flow, code: &str) {
        let reply = format!(
            "评审正文包含 PASS 或 FAIL 都不决定去向\nVIMBER {} {code}\n",
            f.ticket
        );
        // A resume only enqueues. Simulate the dispatcher publishing the job.
        if f.stage == Stage::Queued {
            assert!(f.parse(&reply).is_none());
            f.stage = Stage::Waiting;
        }
        let (signal, report) = f.parse(&reply).unwrap();
        f.receive(signal, report);
        if f.stage == Stage::Queued {
            f.stage = Stage::Waiting;
            assert!(f.parse(&reply).is_none(), "previous receipt was reused");
        }
    }

    #[test]
    fn default_counts_first_review_and_never_sends_a_fourth_job() {
        assert!(Flow::new(0).is_err() && Flow::new(10).is_err());
        for max in [1, default_limit(), 9] {
            let mut f = Flow::new(max).unwrap();
            for n in 1..=max {
                assert_eq!((f.role, f.round), (Role::Work, n));
                answer(&mut f, "READY");
                assert_eq!((f.role, f.round), (Role::Check, n));
                answer(&mut f, "REWORK");
            }
            assert_eq!(f.round, max);
            assert_eq!(f.reports.len(), 2 * max as usize);
            assert_eq!(f.stage, Stage::Exhausted);
            assert!(f.resume().is_err());
        }
    }

    #[test]
    fn a_blocker_repeats_neither_a_review_nor_the_other_role() {
        let mut f = Flow::new(default_limit()).unwrap();
        for role in [Role::Work, Role::Check] {
            let before = f.ticket.clone();
            answer(&mut f, "BLOCKED");
            assert_eq!(f.stage, Stage::Blocked);
            f.resume().unwrap();
            assert_ne!(f.ticket, before);
            assert_eq!((f.role, f.round), (role, 1));
            assert!(f.resume().is_err());
            answer(&mut f, if role == Role::Work { "READY" } else { "PASS" });
        }
        assert_eq!(f.stage, Stage::Passed);
        assert_eq!(f.round, 1);
        assert!(f.resume().is_err());
    }

    #[test]
    fn role_ticket_final_line_and_uniqueness_are_all_required() {
        let mut f = Flow::new(3).unwrap();
        let key = &f.ticket;
        for s in [
            "验收通过".to_string(),
            "结果 PASS".into(),
            "VIMBER other READY".into(),
            format!("VIMBER {key} PASS"),
            format!("VIMBER {key} REWORK"),
            format!("> VIMBER {key} READY"),
            format!("VIMBER {key} READY\nnot final"),
            format!("VIMBER {key} READY\nVIMBER {key} BLOCKED"),
            format!("VIMBER {key} READY!"),
            format!("VIMBER {key} BLOCKED\n```"),
        ] {
            assert!(f.parse(&s).is_none());
        }
        answer(&mut f, "READY");
        assert!(f.parse(&format!("VIMBER {} READY", f.ticket)).is_none());
        f.baseline = Some(123);
        f.incomplete(123);
        assert_eq!(f.stage, Stage::Waiting);
        f.incomplete(456);
        assert_eq!(f.stage, Stage::Missing);
        f.resume().unwrap();
        assert!(f.clarification);
        assert_eq!((f.role, f.round), (Role::Check, 1));
        answer(&mut f, "PASS");
        assert_eq!(f.stage, Stage::Passed);
    }
}
