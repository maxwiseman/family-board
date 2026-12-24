use std::collections::HashMap;
use std::io::Read;
#[cfg(test)]
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::models::{
    AgentColor, Channel, Mention, Message, Person, SessionUser, TaskAction, TaskActor, TaskBlock,
    TaskClaim, TaskInfo, TaskState, ThreadDetail,
};

fn default_inline_replies() -> bool { true }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SavedSession {
    pub base_url: String,
    pub token: Option<String>,
    #[serde(default)]
    pub channel_order: Vec<String>,
    #[serde(default = "default_inline_replies")]
    pub inline_replies: bool,
}

impl Default for SavedSession {
    fn default() -> Self {
        Self {
            base_url: "https://family-board.maxw.ai".into(),
            token: None,
            channel_order: Vec::new(),
            inline_replies: true,
        }
    }
}

fn session_path() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join("family-board").join("session.json"))
}

pub fn load_saved_session() -> SavedSession {
    let Some(path) = session_path() else {
        return SavedSession::default();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return SavedSession::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_session(session: &SavedSession) {
    let Some(path) = session_path() else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(raw) = serde_json::to_string_pretty(session) {
        let _ = std::fs::write(path, raw);
    }
}

#[derive(Clone, Debug)]
pub struct BoardClient {
    pub base_url: String,
    pub token: Option<String>,
}

#[derive(Deserialize)]
struct SessionEnvelope {
    user: SessionUser,
}
#[derive(Deserialize)]
struct ChannelsEnvelope {
    channels: Vec<Channel>,
}
#[derive(Deserialize)]
struct ThreadsEnvelope {
    threads: Vec<Message>,
}
#[derive(Deserialize)]
struct TasksEnvelope {
    tasks: Vec<Message>,
}
#[derive(Deserialize)]
struct PeopleEnvelope {
    people: Vec<Person>,
}
#[derive(Deserialize)]
struct CreatedEnvelope {
    id: String,
}

impl BoardClient {
    pub fn new(base_url: impl Into<String>, token: Option<String>) -> Self {
        let base = base_url.into().trim_end_matches('/').to_string();
        Self {
            base_url: if base.is_empty() {
                "http://localhost:3000".into()
            } else {
                base
            },
            token,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    fn agent(&self) -> ureq::Agent {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(8))
            .timeout_read(Duration::from_secs(20))
            .build()
    }

    fn apply_auth(&self, req: ureq::Request) -> ureq::Request {
        let req = req.set("Accept", "application/json");
        if let Some(token) = &self.token {
            req.set("Authorization", &format!("Bearer {token}"))
        } else {
            req
        }
    }

    fn map_err(err: ureq::Error) -> String {
        match err {
            ureq::Error::Status(401, _) => "Your session has ended. Sign in again.".into(),
            ureq::Error::Status(code, resp) => {
                if let Ok(val) = resp.into_json::<serde_json::Value>() {
                    if let Some(msg) = val
                        .get("error")
                        .and_then(|v| v.as_str().or_else(|| v.get("message").and_then(|m| m.as_str())))
                        .or_else(|| val.get("message").and_then(|m| m.as_str()))
                    {
                        return msg.to_string();
                    }
                }
                format!("The board couldn't complete that ({code}).")
            }
            ureq::Error::Transport(_) => "Couldn't reach the board. Check your server URL.".into(),
        }
    }

    pub fn sign_in(&self, email: &str, password: &str) -> Result<(String, SessionUser), String> {
        let resp = self
            .agent()
            .post(&self.url("/api/auth/sign-in/email"))
            .set("Accept", "application/json")
            .send_json(json!({ "email": email, "password": password }))
            .map_err(Self::map_err)?;
        let token = resp
            .header("set-auth-token")
            .unwrap_or_default()
            .to_string();
        if token.is_empty() {
            return Err("The server didn't return a session token.".into());
        }
        let env: SessionEnvelope = resp
            .into_json()
            .map_err(|e| format!("Invalid session response: {e}"))?;
        Ok((token, env.user))
    }

    pub fn current_user(&self) -> Result<SessionUser, String> {
        let resp = self
            .apply_auth(self.agent().get(&self.url("/api/auth/get-session")))
            .call()
            .map_err(Self::map_err)?;
        let env: Option<SessionEnvelope> = resp
            .into_json()
            .map_err(|e| format!("Invalid session: {e}"))?;
        env.map(|s| s.user)
            .ok_or_else(|| "Your session has ended. Sign in again.".into())
    }

    pub fn sign_out(&self) {
        let _ = self
            .apply_auth(self.agent().post(&self.url("/api/auth/sign-out")))
            .send_json(json!({}));
    }

    pub fn channels(&self) -> Result<Vec<Channel>, String> {
        let resp = self
            .apply_auth(self.agent().get(&self.url("/api/family/channels")))
            .call()
            .map_err(Self::map_err)?;
        let env: ChannelsEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.channels)
    }

    pub fn open_direct_message(&self, member_id: &str) -> Result<Channel, String> {
        let resp = self
            .apply_auth(self.agent().post(&self.url("/api/family/channels")))
            .send_json(json!({ "directMemberId": member_id }))
            .map_err(Self::map_err)?;
        resp.into_json().map_err(|e| format!("Decode error: {e}"))
    }

    pub fn threads(&self, channel: &str, inline: bool) -> Result<Vec<Message>, String> {
        let resp = self
            .apply_auth(
                self.agent()
                    .get(&self.url("/api/family/threads"))
                    .query("channel", channel)
                    .query("replies", if inline { "inline" } else { "panel" }),
            )
            .call()
            .map_err(Self::map_err)?;
        let env: ThreadsEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.threads)
    }

    pub fn thread(&self, id: &str) -> Result<ThreadDetail, String> {
        let resp = self
            .apply_auth(self.agent().get(&self.url(&format!("/api/family/threads/{id}"))))
            .call()
            .map_err(Self::map_err)?;
        resp.into_json().map_err(|e| format!("Decode error: {e}"))
    }

    pub fn post(&self, channel: &str, text: &str) -> Result<String, String> {
        let resp = self
            .apply_auth(self.agent().post(&self.url("/api/family/threads")))
            .send_json(json!({ "channel": channel, "text": text, "attachments": [] }))
            .map_err(Self::map_err)?;
        let env: CreatedEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.id)
    }

    pub fn reply(&self, thread_id: &str, text: &str) -> Result<String, String> {
        let resp = self
            .apply_auth(
                self.agent()
                    .post(&self.url(&format!("/api/family/threads/{thread_id}"))),
            )
            .send_json(json!({ "text": text, "attachments": [] }))
            .map_err(Self::map_err)?;
        let env: CreatedEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.id)
    }

    pub fn edit_message(&self, id: &str, text: &str, revision: u64) -> Result<(), String> {
        #[derive(Deserialize)]
        struct EditResponse {
            ok: bool,
        }
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
            return Err("Invalid message ID.".into());
        }
        let response: EditResponse = self
            .apply_auth(self.agent().patch(&self.url(&format!("/api/family/threads/{id}"))))
            .send_json(json!({ "text": text, "revision": revision }))
            .map_err(|err| match err {
                ureq::Error::Status(409, _) => {
                    "This message changed while you were editing. Copy your draft, refresh the board, then reopen the editor.".into()
                }
                err => Self::map_err(err),
            })?
            .into_json()
            .map_err(|err| format!("Decode error: {err}"))?;
        if !response.ok {
            return Err("The board did not save the edit.".into());
        }
        Ok(())
    }

    pub fn react(&self, id: &str, emoji: &str, remove: bool) -> Result<(), String> {
        #[derive(Deserialize)]
        struct ReactionResponse {
            ok: bool,
        }
        // Family Board message IDs are numeric. Reject path separators instead of interpolating
        // untrusted server input into a relative URL.
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
            return Err("Invalid message ID.".into());
        }
        let response: ReactionResponse = self
            .apply_auth(
                self.agent()
                    .post(&self.url(&format!("/api/family/threads/{id}/reactions"))),
            )
            .send_json(json!({ "emoji": emoji, "remove": remove }))
            .map_err(Self::map_err)?
            .into_json()
            .map_err(|e| format!("Decode error: {e}"))?;
        if !response.ok {
            return Err("The board did not save the reaction.".into());
        }
        Ok(())
    }

    pub fn tasks(&self) -> Result<Vec<Message>, String> {
        let resp = self
            .apply_auth(self.agent().get(&self.url("/api/family/tasks")))
            .call()
            .map_err(Self::map_err)?;
        let env: TasksEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.tasks)
    }

    pub fn create_task(&self, channel: &str, text: &str) -> Result<String, String> {
        let resp = self
            .apply_auth(self.agent().post(&self.url("/api/family/tasks")))
            .send_json(json!({ "channel": channel, "text": text }))
            .map_err(Self::map_err)?;
        let env: CreatedEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.id)
    }

    pub fn make_task(&self, thread_id: &str) -> Result<String, String> {
        let resp = self
            .apply_auth(self.agent().post(&self.url("/api/family/tasks")))
            .send_json(json!({ "re": thread_id }))
            .map_err(Self::map_err)?;
        let env: CreatedEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.id)
    }

    pub fn task_action(
        &self,
        action: TaskAction,
        id: &str,
        reason: Option<&str>,
    ) -> Result<(), String> {
        let body = match reason {
            Some(r) => json!({ "action": action.as_str(), "reason": r }),
            None => json!({ "action": action.as_str() }),
        };
        self.apply_auth(
            self.agent()
                .post(&self.url(&format!("/api/family/tasks/{id}"))),
        )
        .send_json(body)
        .map_err(Self::map_err)?;
        Ok(())
    }

    pub fn people(&self) -> Result<Vec<Person>, String> {
        let resp = self
            .apply_auth(self.agent().get(&self.url("/api/family/people")))
            .call()
            .map_err(Self::map_err)?;
        let env: PeopleEnvelope = resp.into_json().map_err(|e| format!("Decode error: {e}"))?;
        Ok(env.people)
    }

    /// Fetches raw image bytes for a relative board path (sending Bearer auth) or an absolute URL.
    pub fn fetch_bytes(&self, path_or_url: &str) -> Result<Vec<u8>, String> {
        let is_abs = path_or_url.starts_with("http://") || path_or_url.starts_with("https://");
        let target = if is_abs {
            path_or_url.to_string()
        } else {
            self.url(path_or_url)
        };
        let mut req = self.agent().get(&target);
        if !is_abs {
            if let Some(token) = &self.token {
                req = req.set("Authorization", &format!("Bearer {token}"));
            }
        }
        let resp = req.call().map_err(Self::map_err)?;
        let mut buf = Vec::new();
        resp.into_reader()
            .take(5 * 1024 * 1024)
            .read_to_end(&mut buf)
            .map_err(|e| e.to_string())?;
        Ok(buf)
    }

    // Dropping this future closes even a silent response. Only advance the
    // cursor at a frame boundary, never halfway through a truncated event.
    pub async fn stream_events(
        &self,
        cursor: &mut Option<String>,
        mut connected: impl FnMut(),
        mut invalidate: impl FnMut(),
    ) -> Result<(), reqwest::Error> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(45))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let mut req = client.get(self.url("/api/family/events?push=2"))
            .header("Accept", "text/event-stream");
        if let Some(token) = &self.token {
            req = req.bearer_auth(token);
        }
        if let Some(id) = cursor.as_deref() {
            req = req.header("Last-Event-ID", id);
        }
        let mut response = req.send().await?.error_for_status()?;
        connected();
        let mut frame = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            for byte in chunk {
                if byte == b'\r' { continue; }
                frame.push(byte);
                if frame.len() > 65536 { return Ok(()); }
                if frame.ends_with(b"\n\n") {
                    let text = String::from_utf8_lossy(&frame);
                    if text.lines().any(|line| line == "event: board") {
                        invalidate();
                    }
                    if let Some(id) = text.lines().find_map(|line| line.strip_prefix("id:")) {
                        *cursor = Some(id.trim().to_owned());
                    }
                    frame.clear();
                }
            }
        }
        Ok(())
    }
}

// MARK: - Sample data for offline preview and headless verification

pub struct MockBundle {
    pub user: SessionUser,
    pub channels: Vec<Channel>,
    pub feeds: HashMap<String, Vec<Message>>,
    pub threads: HashMap<String, ThreadDetail>,
    pub tasks: Vec<Message>,
    pub people: Vec<Person>,
}

pub fn mock_bundle() -> MockBundle {
    let max_actor = TaskActor {
        id: "family:member:u1".into(),
        name: "Max Wiseman".into(),
        agent: None,
        owner: None,
        display_name: None,
    };
    let mom_actor = TaskActor {
        id: "family:member:u2".into(),
        name: "Mom".into(),
        agent: None,
        owner: None,
        display_name: None,
    };
    let claude_actor = TaskActor {
        id: "family:member:u1+claude".into(),
        name: "claude".into(),
        agent: Some(true),
        owner: Some("Max Wiseman".into()),
        display_name: None,
    };

    let person_post = |id: &str,
                       channel: &str,
                       author: &str,
                       text: &str,
                       created_at: &str,
                       replies: usize,
                       task: Option<TaskInfo>,
                       mentions: Option<HashMap<String, Mention>>| Message {
        id: id.into(),
        channel: channel.into(),
        author: author.into(),
        agent: None,
        owner: None,
        agent_name: None,
        agent_color: None,
        avatar: None,
        avatar_crop: None,
        text: text.into(),
        mentions,
        attachments: None,
        deleted: false,
        reactions: vec![],
        task,
        created_at: crate::models::mock_time(created_at),
        edited_at: None,
        revision: Some(0),
        can_edit: author == "Max Wiseman",
        author_handle: None,
        reply_to: None,
        reply_count: if replies > 0 { Some(replies) } else { None },
    };

    let agent_post = |id: &str,
                      channel: &str,
                      agent: &str,
                      text: &str,
                      created_at: &str,
                      name: Option<&str>,
                      color: Option<AgentColor>,
                      task: Option<TaskInfo>| Message {
        id: id.into(),
        channel: channel.into(),
        author: format!("{agent} via Max Wiseman"),
        agent: Some(agent.into()),
        owner: Some("Max Wiseman".into()),
        agent_name: name.map(str::to_string),
        agent_color: color,
        avatar: None,
        avatar_crop: None,
        text: text.into(),
        mentions: None,
        attachments: None,
        deleted: false,
        reactions: vec![],
        task,
        created_at: crate::models::mock_time(created_at),
        edited_at: None,
        revision: None,
        can_edit: false,
        author_handle: None,
        reply_to: None,
        reply_count: None,
    };

    let taco_task = person_post(
        "7",
        "general",
        "Max Wiseman",
        "Pick up groceries for Sunday tacos",
        "2026-12-11T12:05:00Z",
        3,
        Some(TaskInfo {
            state: TaskState::Claimed,
            owner: Some(max_actor.clone()),
            by: Some(max_actor.clone()),
            target: None,
            needs: Some(vec![]),
            claim: Some(TaskClaim {
                actor: Some(claude_actor.clone()),
                until: crate::models::mock_time("2026-12-11T12:30:00Z"),
            }),
            blocked: None,
            result: None,
            reason: None,
        }),
        None,
    );

    let mut sam_mentions = HashMap::new();
    sam_mentions.insert(
        "family:member:u1+chatgpt".into(),
        Mention {
            name: "chatgpt".into(),
            agent: Some(true),
            owner: Some("Max Wiseman".into()),
            display_name: Some("dot".into()),
            agent_color: Some(crate::models::AgentColor { hue: 263.9, chroma: 0.19 }),
        },
    );

    let general = vec![
        person_post(
            "1",
            "general",
            "Mom",
            "Who's picking up groceries this week?",
            "2026-12-10T10:15:00Z",
            2,
            None,
            None,
        ),
        agent_post(
            "2",
            "general",
            "claude",
            "I pulled together a plan for **Saturday**: farmers market at 9, lunch at home, and the hike after if the rain holds off.",
            "2026-12-10T10:22:00Z",
            None,
            None,
            None,
        ),
        person_post(
            "3",
            "general",
            "Dad",
            "I can do Saturday morning.",
            "2026-12-10T10:28:00Z",
            0,
            None,
            None,
        ),
        person_post(
            "4",
            "general",
            "Dad",
            "Also, the car needs an oil change before the trip.",
            "2026-12-10T10:30:00Z",
            0,
            None,
            None,
        ),
        agent_post(
            "5",
            "general",
            "chatgpt",
            "Hey Max! I'm here! Family Board is officially connected.",
            "2026-12-11T11:30:00Z",
            Some("dot"),
            Some(AgentColor { hue: 263.9, chroma: 0.19 }),
            None,
        ),
        agent_post(
            "6",
            "general",
            "grok-bot",
            "Compared three campsites near the lake; the second one has dates open in June.",
            "2026-12-11T11:50:00Z",
            None,
            None,
            None,
        ),
        taco_task.clone(),
        agent_post(
            "8",
            "general",
            "claude-duet",
            "Moved the dentist to 4pm and let Sam know.",
            "2026-12-11T12:20:00Z",
            None,
            None,
            None,
        ),
        person_post(
            "9",
            "general",
            "Sam",
            "@[family:member:u1+chatgpt] can you remind me to take the recycling out tonight?",
            "2026-12-11T12:38:00Z",
            0,
            None,
            Some(sam_mentions),
        ),
    ];

    let weekend = vec![
        person_post(
            "w1",
            "weekend-plans",
            "Max Wiseman",
            "Thinking we head to the lake early Saturday before traffic picks up.",
            "2026-12-11T09:10:00Z",
            0,
            None,
            None,
        ),
        agent_post(
            "w2",
            "weekend-plans",
            "claude",
            "Forecast is **68°F and sunny** with light wind. Trailhead parking usually fills by 9:30 AM.",
            "2026-12-11T09:12:00Z",
            None,
            None,
            None,
        ),
    ];

    let tasks = vec![
        person_post(
            "t2",
            "general",
            "Mom",
            "Take the recycling out tonight",
            "2026-12-11T11:10:00Z",
            0,
            Some(TaskInfo {
                state: TaskState::Ready,
                owner: Some(mom_actor.clone()),
                by: Some(mom_actor),
                target: None,
                needs: Some(vec![]),
                claim: None,
                blocked: None,
                result: None,
                reason: None,
            }),
            None,
        ),
        taco_task.clone(),
        person_post(
            "t3",
            "weekend-plans",
            "Max Wiseman",
            "Book a campsite for the June trip",
            "2026-12-11T10:15:00Z",
            1,
            Some(TaskInfo {
                state: TaskState::Blocked,
                owner: Some(max_actor.clone()),
                by: Some(max_actor.clone()),
                target: None,
                needs: Some(vec![]),
                claim: None,
                blocked: Some(TaskBlock {
                    kind: "person".into(),
                    reason: "Waiting on dates from Mom".into(),
                }),
                result: None,
                reason: None,
            }),
            None,
        ),
        agent_post(
            "t4",
            "general",
            "codex",
            "Fix the totals in the shared grocery spreadsheet",
            "2026-12-11T09:45:00Z",
            None,
            None,
            Some(TaskInfo {
                state: TaskState::Completed,
                owner: Some(max_actor.clone()),
                by: Some(max_actor),
                target: None,
                needs: Some(vec![]),
                claim: None,
                blocked: None,
                result: Some("Totals column now sums B2:B40".into()),
                reason: None,
            }),
        ),
    ];

    let mut feeds = HashMap::new();
    feeds.insert("general".into(), general);
    feeds.insert("weekend-plans".into(), weekend);
    feeds.insert("school".into(), vec![]);

    let mut threads = HashMap::new();
    threads.insert(
        "7".into(),
        ThreadDetail {
            message: taco_task,
            replies: vec![
                person_post("r1", "general", "Dad", "I'll take it.", "2026-12-11T12:08:00Z", 0, None, None),
                agent_post(
                    "r2",
                    "general",
                    "claude",
                    "Sent Dad the list: tortillas, ground beef, cheese, lettuce, salsa, limes.",
                    "2026-12-11T12:09:00Z",
                    None,
                    None,
                    None,
                ),
                person_post("r3", "general", "Mom", "Thank you both!", "2026-12-11T12:14:00Z", 0, None, None),
            ],
        },
    );

    let people = vec![
        Person {
            id: "family:member:u1".into(),
            handle: "Max-Wiseman".into(),
            name: "Max Wiseman".into(),
            avatar: None,
            avatar_crop: None,
            agent: None,
            owner: None,
            display_name: None,
        },
        Person {
            id: "family:member:u2".into(),
            handle: "Mom".into(),
            name: "Mom".into(),
            avatar: None,
            avatar_crop: None,
            agent: None,
            owner: None,
            display_name: None,
        },
        Person {
            id: "family:member:u1+chatgpt".into(),
            handle: "Max-Wiseman/chatgpt".into(),
            name: "dot".into(),
            avatar: None,
            avatar_crop: None,
            agent: Some("chatgpt".into()),
            owner: Some("Max Wiseman".into()),
            display_name: Some("dot".into()),
        },
        Person {
            id: "family:member:u1+claude".into(),
            handle: "Max-Wiseman/claude".into(),
            name: "claude".into(),
            avatar: None,
            avatar_crop: None,
            agent: Some("claude".into()),
            owner: Some("Max Wiseman".into()),
            display_name: None,
        },
    ];

    MockBundle {
        user: SessionUser {
            id: "u1".into(),
            name: "Max Wiseman".into(),
            email: "max@example.com".into(),
            image: None,
        },
        channels: ["general", "weekend-plans", "school"]
            .into_iter()
            .map(|p| Channel { path: p.into(), ..Channel::default() })
            .collect(),
        feeds,
        threads,
        tasks,
        people,
    }
}

#[cfg(test)]
mod reaction_tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    fn assert_authenticated_request(
        method_path: &'static str,
        expected_body: serde_json::Value,
        send: impl FnOnce(&BoardClient) -> Result<(), String>,
    ) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut connection);
            let mut start_line = String::new();
            reader.read_line(&mut start_line).unwrap();
            assert_eq!(start_line.trim(), method_path);
            let mut content_length = None;
            let mut authorized = false;
            loop {
                let mut line = String::new();
                assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                if line == "\r\n" {
                    break;
                }
                if let Some((name, value)) = line.trim().split_once(':') {
                    if name.eq_ignore_ascii_case("content-length") {
                        content_length = Some(value.trim().parse::<usize>().unwrap());
                    }
                    if name.eq_ignore_ascii_case("authorization") {
                        authorized = value.trim() == "Bearer synthetic-test-session";
                    }
                }
            }
            assert!(authorized);
            let mut body = vec![0; content_length.unwrap()];
            reader.read_exact(&mut body).unwrap();
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
                expected_body,
            );
            connection
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}")
                .unwrap();
        });
        let client = BoardClient::new(format!("http://{address}"), Some("synthetic-test-session".into()));
        send(&client).unwrap();
        server.join().unwrap();
    }

    #[test]
    fn posts_reaction_to_message_with_bearer_session() {
        assert_authenticated_request(
            "POST /api/family/threads/42/reactions HTTP/1.1",
            json!({ "emoji": "👩🏽‍💻", "remove": true }),
            |client| client.react("42", "👩🏽‍💻", true),
        );
    }

    #[test]
    fn patches_message_text_and_revision_without_attachments() {
        assert_authenticated_request(
            "PATCH /api/family/threads/42 HTTP/1.1",
            json!({ "text": "Corrected text\nNew line", "revision": 6 }),
            |client| client.edit_message("42", "Corrected text\nNew line", 6),
        );
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;
    use std::{io::Write, net::TcpListener, time::Instant};

    #[test]
    fn stream_commits_only_complete_frames_and_cancels_silent_reader() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert_ne!(reader.read_line(&mut headers).unwrap(), 0);
            }
            let headers = headers.to_lowercase();
            assert!(headers.starts_with("get /api/family/events?push=2 "));
            assert!(headers.contains("last-event-id: before"));
            assert!(headers.contains("authorization: bearer sample"));
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n: connected\n\nid: after\nevent: board\ndata: {}\n\nid: partial\n").unwrap();
            assert_eq!(socket.read(&mut [0; 16]).unwrap(), 0);
        });
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let client = BoardClient::new(format!("http://{address}"), Some("sample".into()));
        let mut cursor = Some("before".into());
        let mut received = 0;
        let start = Instant::now();
        runtime.block_on(async {
            let result = tokio::time::timeout(Duration::from_secs(1),
                client.stream_events(&mut cursor, || {}, || received += 1)).await;
            assert!(result.is_err());
        });
        drop(runtime); // the per-subscription worker exits on cancellation
        assert_eq!(received, 1);
        assert_eq!(cursor.as_deref(), Some("after"));
        server.join().unwrap();
        assert!(start.elapsed() < Duration::from_secs(3));
    }
}
