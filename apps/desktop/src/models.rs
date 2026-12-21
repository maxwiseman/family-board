use std::collections::HashMap;

use chrono::{DateTime, Datelike, Local, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Channel {
    pub path: String,
    pub name: Option<String>,
    #[serde(rename = "private")]
    pub is_private: Option<bool>,
    #[serde(rename = "directMemberId")]
    pub direct_member_id: Option<String>,
    pub avatar: Option<String>,
}

impl Channel {
    pub fn display_name(&self) -> &str {
        self.name.as_deref().filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| Self::fallback_name(&self.path))
    }

    pub fn fallback_name(path: &str) -> &str {
        if path.starts_with("private/") { "private channel" } else { path }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MessageAttachment {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub mime_type: String,
    pub size: usize,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct AgentColor {
    pub hue: f32,
    pub chroma: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mention {
    pub name: String,
    pub agent: Option<bool>,
    pub owner: Option<String>,
    pub display_name: Option<String>,
    pub agent_color: Option<AgentColor>,
}

impl Mention {
    pub fn label(&self) -> String {
        if self.agent == Some(true) {
            self.display_name.clone().unwrap_or_else(|| agent_label(&self.name))
        } else {
            self.name.clone()
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskActor {
    pub id: String,
    pub name: String,
    pub agent: Option<bool>,
    pub owner: Option<String>,
    pub display_name: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskState {
    Waiting,
    Ready,
    Claimed,
    Blocked,
    Completed,
    Failed,
    Canceled,
}

impl TaskState {
    pub fn label(self) -> &'static str {
        match self {
            Self::Waiting => "Waiting",
            Self::Ready => "To do",
            Self::Claimed => "In progress",
            Self::Blocked => "Blocked",
            Self::Completed => "Done",
            Self::Failed => "Failed",
            Self::Canceled => "Canceled",
        }
    }

    pub fn is_open(self) -> bool {
        matches!(self, Self::Waiting | Self::Ready | Self::Claimed | Self::Blocked)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TaskAction {
    Complete,
    Block,
    Unblock,
    Reopen,
    Cancel,
}

impl TaskAction {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Complete => "complete",
            Self::Block => "block",
            Self::Unblock => "unblock",
            Self::Reopen => "reopen",
            Self::Cancel => "cancel",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TaskClaim {
    pub actor: Option<TaskActor>,
    pub until: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TaskBlock {
    pub kind: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TaskInfo {
    pub state: TaskState,
    pub owner: Option<TaskActor>,
    pub by: Option<TaskActor>,
    #[serde(rename = "for")]
    pub target: Option<TaskActor>,
    pub needs: Option<Vec<String>>,
    pub claim: Option<TaskClaim>,
    pub blocked: Option<TaskBlock>,
    pub result: Option<String>,
    pub reason: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Reaction {
    pub kind: String,
    pub emoji: Option<String>,
    pub mine: bool,
    pub names: Vec<String>,
}

impl Reaction {
    pub fn glyph(&self) -> &str {
        self.emoji.as_deref().unwrap_or(match self.kind.as_str() {
            "thumbs_up" => "👍",
            "heart" => "❤️",
            kind => kind,
        })
    }
}

pub const TOOLBAR_REACTIONS: &[(&str, &str)] = &[
    ("👍", "Thumbs up"),
    ("❤️", "Heart"),
    ("😂", "Laugh"),
];

pub const OTHER_REACTIONS: &[(&str, &str)] = &[
    ("🎉", "Celebrate"),
    ("👀", "Eyes"),
    ("✅", "Check"),
    ("🔥", "Fire"),
    ("🙌", "Raised hands"),
];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyReference {
    pub id: String,
    pub handle: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub channel: String,
    pub author: String,
    pub author_handle: Option<String>,
    pub reply_to: Option<ReplyReference>,
    pub agent: Option<String>,
    pub owner: Option<String>,
    pub agent_name: Option<String>,
    pub agent_color: Option<AgentColor>,
    pub avatar: Option<String>,
    pub avatar_crop: Option<bool>,
    pub text: String,
    pub mentions: Option<HashMap<String, Mention>>,
    pub attachments: Option<Vec<MessageAttachment>>,
    pub task: Option<TaskInfo>,
    pub created_at: String,
    pub edited_at: Option<String>,
    pub revision: Option<u64>,
    #[serde(default)]
    pub can_edit: bool,
    pub reply_count: Option<usize>,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub reactions: Vec<Reaction>,
}

impl Message {
    pub fn sender_name(&self) -> String {
        if let Some(agent) = &self.agent {
            self.agent_name.clone().unwrap_or_else(|| agent_label(agent))
        } else {
            self.author.clone()
        }
    }

    pub fn display_time(&self) -> String {
        format_iso_time(&self.created_at)
    }

    pub fn day_key(&self) -> String {
        local_time(&self.created_at)
            .map(|time| time.date_naive().to_string())
            .unwrap_or_else(|| "Today".into())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ThreadDetail {
    pub message: Message,
    pub replies: Vec<Message>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: String,
    pub handle: String,
    pub name: String,
    pub avatar: Option<String>,
    pub avatar_crop: Option<bool>,
    pub agent: Option<String>,
    pub owner: Option<String>,
    pub display_name: Option<String>,
}

impl Person {
    pub fn display(&self) -> String {
        if let Some(agent) = &self.agent {
            self.display_name.clone().unwrap_or_else(|| agent_label(agent))
        } else {
            self.name.clone()
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionUser {
    pub id: String,
    pub name: String,
    pub email: String,
    pub image: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LiveStatus {
    Connecting,
    Live,
    Offline,
}

impl LiveStatus {
    pub fn label(self) -> &'static str {
        match self {
            Self::Connecting => "Connecting…",
            Self::Live => "Live",
            Self::Offline => "Offline",
        }
    }
}

pub struct TaskColumnSpec {
    pub key: &'static str,
    pub title: &'static str,
    /// The state whose icon and color head the column.
    pub icon: TaskState,
    pub states: &'static [TaskState],
}

pub const TASK_COLUMNS: &[TaskColumnSpec] = &[
    TaskColumnSpec {
        key: "todo",
        title: "To do",
        icon: TaskState::Ready,
        states: &[TaskState::Waiting, TaskState::Ready],
    },
    TaskColumnSpec {
        key: "doing",
        title: "In progress",
        icon: TaskState::Claimed,
        states: &[TaskState::Claimed],
    },
    TaskColumnSpec {
        key: "blocked",
        title: "Blocked",
        icon: TaskState::Blocked,
        states: &[TaskState::Blocked, TaskState::Failed],
    },
    TaskColumnSpec {
        key: "done",
        title: "Done",
        icon: TaskState::Completed,
        states: &[TaskState::Completed],
    },
];

pub fn agent_label(agent: &str) -> String {
    let key = agent.split('/').next().unwrap_or(agent).to_ascii_lowercase();
    match key.as_str() {
        "claude-duet" => "Claude Duet".into(),
        "grok-bot" => "Grok Bot".into(),
        "dot" | "dots" => "Dots".into(),
        "chatgpt" => "ChatGPT".into(),
        "claude" => "Claude".into(),
        "codex" => "Codex".into(),
        "fx" => "fx".into(),
        "grok" => "Grok".into(),
        "pi" => "Pi".into(),
        other => {
            let mut chars = other.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => "Agent".into(),
            }
        }
    }
}

pub fn actor_label(actor: &TaskActor) -> String {
    if actor.agent == Some(true) {
        let name = actor.display_name.clone().unwrap_or_else(|| agent_label(&actor.name));
        if let Some(owner) = &actor.owner {
            format!("{name} via {owner}")
        } else {
            name
        }
    } else {
        actor.name.clone()
    }
}

pub fn initials(name: &str) -> String {
    let letters: String = name
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .take(2)
        .filter_map(|s| s.chars().next())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if letters.is_empty() { "?".into() } else { letters }
}

/// Turn mentions into internal Markdown links that the rich-text renderer styles as chips.
pub fn render_mentions(text: &str, mentions: Option<&HashMap<String, Mention>>) -> (String, Vec<Mention>) {
    let Some(map) = mentions else {
        return (text.to_string(), Vec::new());
    };
    let mut out = String::with_capacity(text.len());
    let mut chips = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("@[") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        if let Some(end) = after.find(']') {
            let id = &after[..end];
            if let Some(m) = map.get(id) {
                // Escape Markdown punctuation from editable display names, not just brackets.
                let label = m.label().chars().flat_map(|c| {
                    [c.is_ascii_punctuation().then_some('\\'), Some(c)].into_iter().flatten()
                }).collect::<String>();
                if m.agent == Some(true) {
                    out.push_str(&format!("[@{label}](#family-board-mention-{})", chips.len()));
                    chips.push(m.clone());
                } else {
                    out.push_str(&format!("**@{label}**"));
                }
            } else {
                out.push_str(&rest[start..start + 2 + end + 1]);
            }
            rest = &after[end + 1..];
        } else {
            out.push_str("@[");
            rest = after;
        }
    }
    out.push_str(rest);
    (out, chips)
}

pub fn mention_index(destination: &str) -> Option<usize> {
    destination.strip_prefix("#family-board-mention-")?.parse().ok()
}

/// Converts typed `@handle` references into exact `@[actor-id]` tokens before sending.
pub fn settle_mentions<'a>(text: &str, people: impl Iterator<Item = &'a Person>) -> String {
    let mut sorted: Vec<_> = people.collect();
    sorted.sort_by(|a, b| b.handle.len().cmp(&a.handle.len()));
    let mut result = text.to_string();
    for person in sorted {
        let needle = format!("@{}", person.handle);
        let replacement = format!("@[{}]", person.id);
        // Case-insensitive word-boundary replacement
        let lower_needle = needle.to_ascii_lowercase();
        let mut next = String::with_capacity(result.len());
        let bytes = result.as_bytes();
        let mut i = 0;
        while i < result.len() {
            if i + needle.len() <= result.len()
                && result[i..i + needle.len()].eq_ignore_ascii_case(&lower_needle)
            {
                let prev_ok = i == 0 || bytes[i - 1].is_ascii_whitespace();
                let next_ok = i + needle.len() == result.len()
                    || matches!(
                        bytes[i + needle.len()],
                        b' ' | b'\t' | b'\n' | b'\r' | b'.' | b',' | b'!' | b'?' | b';' | b':' | b')'
                    );
                if prev_ok && next_ok {
                    next.push_str(&replacement);
                    i += needle.len();
                    continue;
                }
            }
            if let Some(ch) = result[i..].chars().next() {
                next.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        }
        result = next;
    }
    result
}

fn local_time(iso: &str) -> Option<DateTime<Local>> {
    DateTime::parse_from_rfc3339(iso).ok().map(|time| time.with_timezone(&Local))
}

/// Formats `2026-12-11T05:35:00Z` as a wall-clock time where the reader is, like `5:35 AM`.
pub fn format_iso_time(iso: &str) -> String {
    local_time(iso).map(|time| time.format("%-I:%M %p").to_string()).unwrap_or_default()
}

/// "Today", "Yesterday", or "Friday, December 11" for a [`Message::day_key`].
pub fn day_label(day_key: &str) -> String {
    day_label_on(day_key, Local::now().date_naive())
}

fn day_label_on(day_key: &str, today: NaiveDate) -> String {
    let Ok(day) = day_key.parse::<NaiveDate>() else {
        return day_key.to_string();
    };
    if day == today {
        "Today".into()
    } else if today.pred_opt() == Some(day) {
        "Yesterday".into()
    } else if day.year() == today.year() {
        day.format("%A, %B %-d").to_string()
    } else {
        day.format("%A, %B %-d, %Y").to_string()
    }
}

/// Messages this close together from one sender share a single avatar and name, as on the web.
const GROUP_WINDOW_MINUTES: i64 = 5;

/// Whether `next` can drop its avatar and name because it directly continues `previous`.
pub fn continues(previous: &Message, next: &Message) -> bool {
    let close = match (local_time(&previous.created_at), local_time(&next.created_at)) {
        (Some(a), Some(b)) => (b - a).num_minutes() < GROUP_WINDOW_MINUTES,
        _ => false,
    };
    close
        && previous.author == next.author
        && previous.day_key() == next.day_key()
        && previous.reply_count.unwrap_or(0) == 0
        && previous.task.is_none()
        && next.task.is_none()
        && previous.reply_to.is_none()
        && next.reply_to.is_none()
}

pub fn now_iso() -> String {
    Local::now().to_rfc3339()
}

/// Moves a sample-data timestamp so the day it was written for (2026-12-11) is always today.
pub fn mock_time(iso: &str) -> String {
    let moved = || {
        let time = iso.trim_end_matches('Z').parse::<NaiveDateTime>().ok()?;
        let offset = time.date() - NaiveDate::from_ymd_opt(2026, 12, 11)?;
        let day = Local::now().date_naive() + offset;
        Some(day.and_time(time.time()).and_local_timezone(Local).earliest()?.to_rfc3339())
    };
    moved().unwrap_or_else(|| iso.to_string())
}

/// A message as plain text, for places too small for Markdown (task cards).
pub fn plain_text(text: &str, mentions: Option<&HashMap<String, Mention>>) -> String {
    let lines: Vec<String> = text
        .lines()
        .filter(|line| !line.trim_start().starts_with("```"))
        .map(|line| {
            let line = line.trim();
            let line = match line.trim_start_matches('#') {
                rest if rest.len() < line.len() && rest.starts_with(' ') => rest.trim_start(),
                _ => line,
            };
            let line = ["> ", "- ", "* ", "+ "].iter().find_map(|m| line.strip_prefix(m)).unwrap_or(line);
            let line = ["[ ] ", "[x] ", "[X] "].iter().find_map(|m| line.strip_prefix(m)).unwrap_or(line);
            unlink(line).replace("**", "").replace("~~", "").replace('`', "")
        })
        .collect();
    let text = lines.join("\n").trim().to_string();
    let Some(mentions) = mentions else { return text };
    mentions.iter().fold(text, |text, (id, who)| {
        text.replace(&format!("@[{id}]"), &format!("@{}", who.label()))
    })
}

/// Turns `[label](url)` into `label`.
fn unlink(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(open) = rest.find('[') {
        let link = rest[open..].find("](").map(|i| open + i).and_then(|mid| {
            let end = mid + rest[mid..].find(')')?;
            (!rest[open + 1..mid].contains([']', '['])).then_some((mid, end))
        });
        let Some((mid, end)) = link else {
            out.push_str(&rest[..=open]);
            rest = &rest[open + 1..];
            continue;
        };
        out.push_str(rest[..open].trim_end_matches('!'));
        out.push_str(&rest[open + 1..mid]);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

pub fn format_size(bytes: usize) -> String {
    match bytes {
        0..1024 => format!("{bytes} B"),
        1024..1_048_576 => format!("{} KB", bytes.div_ceil(1024)),
        _ => format!("{:.1} MB", bytes as f64 / 1_048_576.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_labels_are_relative_to_today() {
        let today = NaiveDate::from_ymd_opt(2027, 1, 1).unwrap();
        assert_eq!(day_label_on("2027-01-01", today), "Today");
        assert_eq!(day_label_on("2026-12-31", today), "Yesterday");
        assert_eq!(day_label_on("2026-12-11", today), "Friday, December 11, 2026");
    }

    #[test]
    fn plain_text_names_mentions_and_drops_markdown() {
        let mentions = HashMap::from([(
            "family:member:u2".to_string(),
            Mention { name: "Mom".into(), agent: None, owner: None, display_name: None, agent_color: None },
        )]);
        let text = "## Ask @[family:member:u2]\n- [ ] the **campsite** `dates` from [here](https://a.test) a[0]";
        assert_eq!(plain_text(text, Some(&mentions)), "Ask @Mom\nthe campsite dates from here a[0]");
    }
}
