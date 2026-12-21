use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use rune::{Pixels, TextEdit};
use rune::edit::SecretInput;
use unicode_segmentation::UnicodeSegmentation;

use crate::api::{
    BoardClient, SavedSession, load_saved_session, mock_bundle, save_session,
};
use crate::avatars::decode_image_bytes;
use crate::models::{
    Channel, LiveStatus, Message, Person, Reaction, SessionUser, TaskAction, TaskBlock, TaskInfo, TaskState,
    ThreadDetail, actor_label, settle_mentions,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum MainView {
    Board,
    Tasks,
    Settings,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SettingsTab {
    Profile,
    Conversations,
    Assistants,
    Updates,
}

#[derive(Clone, PartialEq, Eq)]
pub enum AuthPhase {
    Restoring,
    SignedOut,
    SignedIn(String), // user id
}

#[derive(Clone, PartialEq, Eq)]
pub enum ActiveModal {
    None,
    NewChannel,
    NewDirectMessage,
    NewTask,
    BlockTask { id: String, channel: String },
    React { id: String },
    EditMessage {
        id: String,
        channel: String,
        root: String,
        revision: u64,
    },
}

pub enum UpdateStatus {
    Unavailable,
    Idle,
    Checking,
    Current,
    Ready(velopack::VelopackAsset),
    Installing,
    Restarting,
    Failed,
}

pub enum BgEvent {
    UpdateChecked(Result<Option<velopack::VelopackAsset>, velopack::Error>),
    UpdateInstall(Result<(), velopack::Error>),
    Restored(Result<SessionUser, String>),
    SignedIn(Result<(String, SessionUser), String>),
    Channels(Result<Vec<Channel>, String>),
    Feed {
        channel: String,
        inline: bool,
        result: Result<Vec<Message>, String>,
    },
    Thread {
        id: String,
        result: Result<ThreadDetail, String>,
    },
    Tasks(Result<Vec<Message>, String>),
    People(Result<Vec<Person>, String>),
    DirectMessage(Result<Channel, String>),
    Sent {
        channel: String,
        channel_draft: Option<String>,
        thread_draft: Option<String>,
        thread_id: Option<String>,
        result: Result<(), String>,
    },
    MessageEdited {
        id: String,
        channel: String,
        root: String,
        result: Result<(), String>,
    },
    ReactionMutated {
        id: String,
        result: Result<ThreadDetail, String>,
    },
    TaskMutated {
        channel: String,
        thread_id: Option<String>,
        result: Result<(), String>,
    },
    LiveStatus(LiveStatus),
    LiveTouch {
        channel: Option<String>,
        root: Option<String>,
        channels_changed: bool,
    },
    AvatarLoaded {
        url: String,
        pixels: Option<Pixels>,
    },
}

pub struct AppState {
    pub mock: bool,
    updater: Option<Arc<crate::updates::Updater>>,
    pub update_status: UpdateStatus,
    pub auth: AuthPhase,
    pub user: Option<SessionUser>,
    pub client: BoardClient,

    // Sign-in form
    pub email_edit: TextEdit,
    pub password_edit: SecretInput,
    pub server_edit: TextEdit,
    pub auth_error: Option<String>,
    pub auth_busy: bool,

    // Navigation
    pub view: MainView,
    pub settings_tab: SettingsTab,
    pub active_channel: String,
    pub selected_thread: Option<String>,
    pub task_channel_filter: Option<String>,
    pub search_edit: TextEdit,

    // Kanban drag-and-drop & hover
    pub dragging_task: Option<String>,
    pub drop_hover_col: Option<&'static str>,
    pub task_drag_error: Option<String>,
    pub hovered_message: Option<String>,
    pub mention_highlight: usize,
    pub mention_dismissed_at: Option<usize>,

    // Channel drag-to-reorder & remote avatars
    pub channel_order: Vec<String>,
    pub dragging_channel: Option<String>,
    pub drop_hover_channel: Option<String>,
    pub remote_avatars: HashMap<String, Pixels>,
    pub avatar_inflight: HashSet<String>,

    // Board data
    pub channels: Vec<Channel>,
    pub feeds: HashMap<String, Vec<Message>>,
    pub threads: HashMap<String, ThreadDetail>,
    pub tasks: Vec<Message>,
    pub people: Vec<Person>,
    pub live_status: LiveStatus,
    pub status_error: Option<String>,
    pub reaction_pending: HashSet<String>,
    pub reaction_errors: HashMap<String, String>,

    // Composers
    pub channel_composer: TextEdit,
    channel_drafts: HashMap<String, String>,
    thread_drafts: HashMap<String, String>,
    composing_thread: Option<String>,
    pub inline_replies: bool,
    pub reply_target: Option<(String, String)>,
    pub thread_composer: TextEdit,
    pub sending: bool,
    pub send_error: Option<String>,
    /// A failed thread reply, and the thread it was for.
    pub thread_error: Option<(String, String)>,

    // Modals
    pub modal: ActiveModal,
    pub modal_input: TextEdit,
    pub dm_pending: bool,
    pub dm_error: Option<String>,
    pub reaction_picker_error: Option<String>,
    pub edit_error: Option<String>,
    pub edit_pending: bool,
    pub new_task_channel: String,

    // Background worker plumbing
    pub tx: Sender<BgEvent>,
    pub rx: Receiver<BgEvent>,
    pub waker: Arc<Mutex<Option<Box<dyn Fn() + Send + Sync>>>>,
    pub live_generation: Arc<Mutex<u64>>,
    pub next_mock_id: u32,
}

impl AppState {
    pub fn channel_name<'a>(&'a self, path: &'a str) -> &'a str {
        self.channels.iter()
            .find(|channel| channel.path == path)
            .map(Channel::display_name)
            .unwrap_or_else(|| Channel::fallback_name(path))
    }

    pub fn new(mock: bool) -> Self {
        let saved = load_saved_session();
        let (tx, rx) = mpsc::channel();
        let updater = (!mock).then(crate::updates::Updater::installed).flatten().map(Arc::new);
        let update_status = if updater.is_some() { UpdateStatus::Idle } else { UpdateStatus::Unavailable };
        let mut state = Self {
            mock,
            updater,
            update_status,
            auth: if mock {
                AuthPhase::SignedIn("u1".into())
            } else if saved.token.is_some() {
                AuthPhase::Restoring
            } else {
                AuthPhase::SignedOut
            },
            user: None,
            client: BoardClient::new(saved.base_url.clone(), saved.token),
            email_edit: TextEdit::new(""),
            password_edit: SecretInput::new("").single_line(),
            server_edit: TextEdit::new(saved.base_url),
            auth_error: None,
            auth_busy: false,
            view: MainView::Board,
            settings_tab: SettingsTab::Profile,
            active_channel: "general".into(),
            selected_thread: None,
            task_channel_filter: None,
            search_edit: TextEdit::new(""),
            dragging_task: None,
            drop_hover_col: None,
            task_drag_error: None,
            hovered_message: None,
            mention_highlight: 0,
            mention_dismissed_at: None,
            channel_order: saved.channel_order,
            dragging_channel: None,
            drop_hover_channel: None,
            remote_avatars: HashMap::new(),
            avatar_inflight: HashSet::new(),
            channels: vec![Channel {
                path: "general".into(),
                ..Channel::default()
            }],
            feeds: HashMap::new(),
            threads: HashMap::new(),
            tasks: Vec::new(),
            people: Vec::new(),
            live_status: if mock {
                LiveStatus::Live
            } else {
                LiveStatus::Offline
            },
            status_error: None,
            reaction_pending: HashSet::new(),
            reaction_errors: HashMap::new(),
            channel_composer: TextEdit::new(""),
            channel_drafts: HashMap::new(),
            thread_drafts: HashMap::new(),
            composing_thread: None,
            inline_replies: !mock && saved.inline_replies,
            reply_target: None,
            thread_composer: TextEdit::new(""),
            sending: false,
            send_error: None,
            thread_error: None,
            modal: ActiveModal::None,
            modal_input: TextEdit::new(""),
            dm_pending: false,
            dm_error: None,
            reaction_picker_error: None,
            edit_error: None,
            edit_pending: false,
            new_task_channel: "general".into(),
            tx,
            rx,
            waker: Arc::new(Mutex::new(None)),
            live_generation: Arc::new(Mutex::new(0)),
            next_mock_id: 100,
        };
        if mock {
            state.load_mock_data();
        }
        state
    }

    pub fn load_mock_data(&mut self) {
        let bundle = mock_bundle();
        self.mock = true;
        self.auth = AuthPhase::SignedIn(bundle.user.id.clone());
        self.user = Some(bundle.user);
        self.channels = bundle.channels;
        self.feeds = bundle.feeds;
        self.threads = bundle.threads;
        self.tasks = bundle.tasks;
        self.people = bundle.people;
        self.live_status = LiveStatus::Live;
        self.auth_error = None;
        self.status_error = None;
    }

    pub fn set_waker(&mut self, wake: Box<dyn Fn() + Send + Sync>) {
        if let Ok(mut slot) = self.waker.lock() {
            *slot = Some(wake);
        }
    }

    fn emit_from_bg(
        tx: &Sender<BgEvent>,
        waker: &Arc<Mutex<Option<Box<dyn Fn() + Send + Sync>>>>,
        ev: BgEvent,
    ) {
        let _ = tx.send(ev);
        if let Ok(slot) = waker.lock() {
            if let Some(wake) = slot.as_ref() {
                wake();
            }
        }
    }

    pub fn check_updates(&mut self) {
        if self.mock || !matches!(self.update_status, UpdateStatus::Idle | UpdateStatus::Current | UpdateStatus::Failed) {
            return;
        }
        let Some(updater) = self.updater.clone() else { return };
        self.update_status = UpdateStatus::Checking;
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || Self::emit_from_bg(&tx, &waker, BgEvent::UpdateChecked(updater.check())));
    }

    pub fn can_restart_for_update(&self) -> bool {
        !self.sending && !self.edit_pending &&
            self.modal == ActiveModal::None &&
            self.channel_drafts.is_empty() && self.thread_drafts.is_empty() &&
            self.channel_composer.text.is_empty() &&
            self.thread_composer.text.is_empty()
    }

    pub fn install_update(&mut self) {
        if self.mock || !self.can_restart_for_update() {
            return;
        }
        let (Some(updater), UpdateStatus::Ready(asset)) = (self.updater.clone(), &self.update_status) else { return };
        let asset = asset.clone();
        self.update_status = UpdateStatus::Installing;
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || Self::emit_from_bg(&tx, &waker, BgEvent::UpdateInstall(updater.install(&asset))));
    }

    pub fn start_restore(&mut self) {
        if self.mock || self.auth != AuthPhase::Restoring {
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let res = client.current_user();
            Self::emit_from_bg(&tx, &waker, BgEvent::Restored(res));
        });
    }

    pub fn submit_sign_in(&mut self) {
        let email = self.email_edit.text.trim().to_string();
        let password = self.password_edit.expose_secret(|s| s.to_string());
        let server = self.server_edit.text.trim().to_string();
        if email.is_empty() || password.is_empty() || self.auth_busy {
            return;
        }
        self.auth_busy = true;
        self.auth_error = None;
        self.client = BoardClient::new(server.clone(), None);
        save_session(&SavedSession {
            base_url: self.client.base_url.clone(),
            token: None,
            channel_order: self.channel_order.clone(),
            inline_replies: self.inline_replies,
        });
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let res = client.sign_in(&email, &password);
            Self::emit_from_bg(&tx, &waker, BgEvent::SignedIn(res));
        });
    }

    pub fn sign_out(&mut self) {
        if let Ok(mut generation) = self.live_generation.lock() {
            *generation += 1;
        }
        if !self.mock {
            let client = self.client.clone();
            thread::spawn(move || client.sign_out());
            save_session(&SavedSession {
                base_url: self.client.base_url.clone(),
                token: None,
                channel_order: self.channel_order.clone(),
                inline_replies: self.inline_replies,
            });
        }
        self.mock = false;
        self.client.token = None;
        self.user = None;
        self.auth = AuthPhase::SignedOut;
        // Drop pending responses, private conversations and drafts with this session.
        (self.tx, self.rx) = mpsc::channel();
        self.channels.clear();
        self.feeds.clear();
        self.threads.clear();
        self.tasks.clear();
        self.people.clear();
        self.remote_avatars.clear();
        self.avatar_inflight.clear();
        self.active_channel = "general".into();
        self.channel_drafts.clear();
        self.thread_drafts.clear();
        self.channel_composer = TextEdit::new("");
        self.thread_composer = TextEdit::new("");
        self.composing_thread = None;
        self.reply_target = None;
        self.task_channel_filter = None;
        self.search_edit = TextEdit::new("");
        self.dm_pending = false;
        self.sending = false;
        self.reaction_pending.clear();
        self.reaction_errors.clear();
        self.edit_pending = false;
        self.close_modal();
        self.selected_thread = None;
        self.view = MainView::Board;
        self.live_status = LiveStatus::Offline;
    }

    pub fn refresh_all(&mut self) {
        if self.mock {
            return;
        }
        self.fetch_channels();
        let ch = self.active_channel.clone();
        self.fetch_feed(&ch);
        self.fetch_tasks();
        self.fetch_people();
        if let Some(tid) = self.selected_thread.clone() {
            self.fetch_thread(&tid);
        }
    }

    pub fn fetch_channels(&self) {
        if self.mock {
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let res = client.channels();
            Self::emit_from_bg(&tx, &waker, BgEvent::Channels(res));
        });
    }

    pub fn fetch_feed(&self, channel: &str) {
        if self.mock {
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        let ch = channel.to_string();
        let inline = self.inline_replies;
        thread::spawn(move || {
            let res = client.threads(&ch, inline);
            Self::emit_from_bg(&tx, &waker, BgEvent::Feed { channel: ch, inline, result: res });
        });
    }

    pub fn fetch_thread(&self, id: &str) {
        if self.mock {
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        let tid = id.to_string();
        thread::spawn(move || {
            let res = client.thread(&tid);
            Self::emit_from_bg(&tx, &waker, BgEvent::Thread { id: tid, result: res });
        });
    }

    pub fn fetch_tasks(&self) {
        if self.mock {
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let res = client.tasks();
            Self::emit_from_bg(&tx, &waker, BgEvent::Tasks(res));
        });
    }

    pub fn fetch_people(&self) {
        if self.mock {
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            Self::emit_from_bg(&tx, &waker, BgEvent::People(client.people()));
        });
    }

    pub fn start_live_stream(&mut self) {
        if self.mock {
            return;
        }
        let my_gen = {
            let Ok(mut g) = self.live_generation.lock() else {
                return;
            };
            *g += 1;
            *g
        };
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        let gen_ref = self.live_generation.clone();
        thread::spawn(move || {
            let mut last_id: Option<String> = None;
            let mut delay = 1u64;
            loop {
                if gen_ref.lock().map(|g| *g != my_gen).unwrap_or(true) {
                    return;
                }
                Self::emit_from_bg(&tx, &waker, BgEvent::LiveStatus(LiveStatus::Connecting));
                let res = client.stream_events(
                    &mut last_id,
                    || {
                        delay = 1;
                        Self::emit_from_bg(&tx, &waker, BgEvent::LiveStatus(LiveStatus::Live));
                    },
                    |ev| {
                        let channel = ev
                            .message
                            .as_ref()
                            .and_then(|m| m.channel.clone())
                            .or_else(|| ev.payload.as_ref().and_then(|p| p.channel.clone()));
                        let id = ev
                            .message
                            .as_ref()
                            .and_then(|m| m.id.clone())
                            .or_else(|| ev.payload.as_ref().and_then(|p| p.id.clone()));
                        let root = ev
                            .message
                            .as_ref()
                            .and_then(|m| m.re.clone())
                            .or_else(|| ev.payload.as_ref().and_then(|p| p.re.clone()))
                            .or(id);
                        let channels_changed = ev.kind == "channel.created"
                            || (ev.kind == "message.posted"
                                && ev.message.as_ref().and_then(|m| m.re.as_ref()).is_none());
                        Self::emit_from_bg(
                            &tx,
                            &waker,
                            BgEvent::LiveTouch {
                                channel,
                                root,
                                channels_changed,
                            },
                        );
                    },
                );
                if gen_ref.lock().map(|g| *g != my_gen).unwrap_or(true) {
                    return;
                }
                if res.is_err() {
                    Self::emit_from_bg(&tx, &waker, BgEvent::LiveStatus(LiveStatus::Offline));
                }
                thread::sleep(Duration::from_secs(delay));
                delay = (delay * 2).min(30);
            }
        });
    }

    pub fn is_dm(&self, path: &str) -> bool {
        self.channels.iter().any(|c| c.path == path && c.direct_member_id.is_some())
    }

    pub fn is_private(&self, path: &str) -> bool {
        path.starts_with("private/")
    }

    pub fn conversation_label(&self, path: &str) -> String {
        let name = self.channel_name(path);
        // Private channels have ordinary names, not #slugs.
        if self.is_dm(path) || self.is_private(path) { name.to_owned() } else { format!("#{name}") }
    }

    pub fn dm_recipients(&self) -> Vec<&Person> {
        let Some(user) = &self.user else { return vec![] };
        let me = format!("family:member:{}", user.id);
        let query = self.modal_input.text.trim().to_lowercase();
        let mut people: Vec<_> = self.people.iter().filter(|p| {
            p.agent.is_none() && p.id != me
                && format!("{} @{}", p.name, p.handle).to_lowercase().contains(&query)
        }).collect();
        people.sort_by_cached_key(|p| p.name.to_lowercase());
        people
    }

    pub fn open_dm(&mut self, id: &str) {
        if self.dm_pending { return; }
        let Some(person) = self.dm_recipients().into_iter().find(|p| p.id == id) else { return };
        if let Some(channel) = self.channels.iter().find(|c| c.direct_member_id.as_deref() == Some(id)) {
            let path = channel.path.clone();
            self.close_modal();
            self.select_channel(path);
        } else if self.mock {
            self.enter_dm(Channel {
                path: format!("private/mock-{}", person.handle),
                name: Some(person.name.clone()),
                direct_member_id: Some(person.id.clone()),
                avatar: person.avatar.clone(),
                is_private: Some(true),
            });
        } else {
            self.dm_pending = true;
            self.dm_error = None;
            let id = id.to_owned();
            let client = self.client.clone();
            let tx = self.tx.clone();
            let waker = self.waker.clone();
            thread::spawn(move || {
                let result = client.open_direct_message(&id);
                Self::emit_from_bg(&tx, &waker, BgEvent::DirectMessage(result));
            });
        }
    }

    fn enter_dm(&mut self, channel: Channel) {
        let path = channel.path.clone();
        self.channels.retain(|c| c.path != path);
        self.channels.push(channel);
        self.close_modal();
        self.select_channel(path);
        self.start_live_stream();
    }

    pub fn select_channel(&mut self, channel: String) {
        if self.active_channel != channel {
            if !self.channel_composer.text.is_empty() {
                self.channel_drafts.insert(self.active_channel.clone(), self.channel_composer.text.clone());
            }
            self.channel_composer = TextEdit::new(self.channel_drafts.remove(&channel).unwrap_or_default());
            self.send_error = None;
        }
        self.reply_target = None;
        self.active_channel = channel.clone();
        self.view = MainView::Board;
        self.selected_thread = None;
        self.search_edit = TextEdit::new("");
        self.fetch_feed(&channel);
    }

    pub fn set_inline_replies(&mut self, inline: bool) {
        self.inline_replies = inline;
        self.reply_target = None;
        self.selected_thread = None;
        if !self.mock {
            let mut saved = load_saved_session();
            saved.inline_replies = inline;
            save_session(&saved);
            self.feeds.clear();
            self.fetch_feed(&self.active_channel);
        }
    }

    pub fn reply_from_feed(&mut self, message: &Message) {
        if self.sending || message.deleted { return; }
        if !self.inline_replies {
            self.open_thread(message.id.clone());
            return;
        }
        let (id, label) = if let Some(target) = &message.reply_to {
            (target.id.clone(), target.handle.as_ref().map(|h| format!("@{h}")).unwrap_or_else(|| "an earlier message".into()))
        } else {
            (message.id.clone(), message.author_handle.as_ref().map(|h| format!("@{h}")).unwrap_or_else(|| message.sender_name()))
        };
        self.send_error = None;
        self.reply_target = Some((id, label));
    }

    pub fn open_thread(&mut self, id: String) {
        if self.composing_thread.as_ref() != Some(&id) {
            if let Some(previous) = self.composing_thread.replace(id.clone())
                && !self.thread_composer.text.is_empty() {
                self.thread_drafts.insert(previous, self.thread_composer.text.clone());
            }
            self.thread_composer = TextEdit::new(self.thread_drafts.remove(&id).unwrap_or_default());
        }
        self.selected_thread = Some(id.clone());
        if self.mock {
            if !self.threads.contains_key(&id) {
                let found = self
                    .feeds
                    .values()
                    .flatten()
                    .chain(self.tasks.iter())
                    .find(|m| m.id == id)
                    .cloned();
                if let Some(msg) = found {
                    self.threads.insert(
                        id,
                        ThreadDetail {
                            message: msg,
                            replies: vec![],
                        },
                    );
                }
            }
        } else {
            self.fetch_thread(&id);
        }
    }

    pub fn open_reaction_picker(&mut self, id: String) {
        self.modal = ActiveModal::React { id };
        self.modal_input = TextEdit::new("");
        self.reaction_picker_error = None;
    }

    pub fn add_reaction(&mut self, id: String, emoji: String) {
        let emoji = emoji.trim();
        // Keep sequences such as skin tones, flags, keycaps and ZWJ emoji intact. The server
        // remains authoritative about whether this single grapheme is an RGI emoji.
        if emoji.is_ascii() || emoji.len() > 128 || emoji.graphemes(true).count() != 1 {
            self.reaction_picker_error = Some("Choose or paste one emoji.".into());
            return;
        }
        self.modal = ActiveModal::None;
        self.modal_input = TextEdit::new("");
        self.set_reaction(id, emoji.to_owned(), false);
    }

    pub fn set_reaction(&mut self, id: String, emoji: String, remove: bool) {
        self.reaction_errors.remove(&id);
        if self.mock {
            let (kind, glyph) = match emoji.as_str() {
                "thumbs_up" | "👍" => ("thumbs_up", "👍"),
                "heart" | "❤" | "❤️" => ("heart", "❤️"),
                glyph => (glyph, glyph),
            };
            let name = self
                .user
                .as_ref()
                .map(|user| user.name.as_str())
                .unwrap_or("You");
            let update = |message: &mut Message| {
                if message.id != id || message.deleted {
                    return;
                }
                let existing = message
                    .reactions
                    .iter_mut()
                    .find(|item| item.kind == kind);
                match existing {
                    Some(reaction) if remove && reaction.mine => {
                        reaction.mine = false;
                        if let Some(index) = reaction.names.iter().position(|actor| actor == name) {
                            reaction.names.remove(index);
                        }
                    }
                    Some(reaction) if !remove && !reaction.mine => {
                        reaction.mine = true;
                        reaction.names.push(name.into());
                    }
                    None if !remove => message.reactions.push(Reaction {
                        kind: kind.into(),
                        emoji: Some(glyph.into()),
                        mine: true,
                        names: vec![name.into()],
                    }),
                    _ => {}
                }
                message.reactions.retain(|item| !item.names.is_empty());
            };
            self.feeds.values_mut().flatten().for_each(update);
            self.tasks.iter_mut().for_each(update);
            for detail in self.threads.values_mut() {
                update(&mut detail.message);
                detail.replies.iter_mut().for_each(update);
            }
            return;
        }

        if !self.reaction_pending.insert(id.clone()) {
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            // GET on a reply returns its containing thread, with authoritative counts and names.
            let result = client.react(&id, &emoji, remove).and_then(|()| {
                client
                    .thread(&id)
                    .map_err(|_| "Reaction saved. Reload to see the update.".into())
            });
            Self::emit_from_bg(&tx, &waker, BgEvent::ReactionMutated { id, result });
        });
    }

    pub fn send_channel_message(&mut self) {
        let raw = self.channel_composer.text.trim().to_string();
        if raw.is_empty() || self.sending {
            return;
        }
        let channel = self.active_channel.clone();
        let target = self.reply_target.clone();
        if self.mock {
            self.next_mock_id += 1;
            let id = format!("m{}", self.next_mock_id);
            let author = self
                .user
                .as_ref()
                .map(|u| u.name.clone())
                .unwrap_or_else(|| "Max Wiseman".into());
            let mut msg = Message {
                id,
                channel: channel.clone(),
                author,
                agent: None,
                owner: None,
                agent_name: None,
                agent_color: None,
                avatar: None,
                avatar_crop: None,
                text: raw,
                mentions: None,
                attachments: None,
                deleted: false,
                reactions: vec![],
                task: None,
                created_at: crate::models::now_iso(),
                edited_at: None,
                revision: Some(0),
                can_edit: true,
                author_handle: None,
                reply_to: None,
                reply_count: None,
            };
            if let Some((root, label)) = target {
                msg.reply_to = Some(crate::models::ReplyReference {
                    id: root,
                    handle: label.strip_prefix('@').map(str::to_owned),
                });
            }
            self.feeds.entry(channel).or_default().push(msg);
            self.reply_target = None;
            self.channel_composer = TextEdit::new("");
            return;
        }
        let settled = settle_mentions(&raw, self.people_in(&channel));
        self.sending = true;
        self.send_error = None;
        let draft = self.channel_composer.text.clone();
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let thread_id = target.map(|(id, _)| id);
            let res = match thread_id.as_deref() {
                Some(id) => client.reply(id, &settled),
                None => client.post(&channel, &settled),
            }.map(|_| ());
            Self::emit_from_bg(
                &tx,
                &waker,
                BgEvent::Sent {
                    channel,
                    thread_id,
                    channel_draft: Some(draft),
                    thread_draft: None,
                    result: res,
                },
            );
        });
    }

    pub fn send_thread_reply(&mut self) {
        let raw = self.thread_composer.text.trim().to_string();
        let Some(tid) = self.selected_thread.clone() else {
            return;
        };
        if raw.is_empty() || self.sending {
            return;
        }
        let channel = self
            .threads
            .get(&tid)
            .map(|t| t.message.channel.clone())
            .unwrap_or_else(|| self.active_channel.clone());
        if self.mock {
            self.next_mock_id += 1;
            let id = format!("r{}", self.next_mock_id);
            let author = self
                .user
                .as_ref()
                .map(|u| u.name.clone())
                .unwrap_or_else(|| "Max Wiseman".into());
            let reply = Message {
                id,
                channel: channel.clone(),
                author,
                agent: None,
                owner: None,
                agent_name: None,
                agent_color: None,
                avatar: None,
                avatar_crop: None,
                text: raw,
                mentions: None,
                attachments: None,
                deleted: false,
                reactions: vec![],
                task: None,
                created_at: crate::models::now_iso(),
                edited_at: None,
                revision: Some(0),
                can_edit: true,
                author_handle: None,
                reply_to: None,
                reply_count: None,
            };
            if let Some(detail) = self.threads.get_mut(&tid) {
                detail.replies.push(reply);
                detail.message.reply_count = Some(detail.replies.len());
            }
            if let Some(list) = self.feeds.get_mut(&channel) {
                if let Some(m) = list.iter_mut().find(|m| m.id == tid) {
                    m.reply_count = Some(m.reply_count.unwrap_or(0) + 1);
                }
            }
            self.thread_composer = TextEdit::new("");
            return;
        }
        let settled = settle_mentions(&raw, self.people_in(&channel));
        self.sending = true;
        self.thread_error = None;
        let draft = self.thread_composer.text.clone();
        self.thread_composer = TextEdit::new("");
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let res = client.reply(&tid, &settled).map(|_| ());
            Self::emit_from_bg(
                &tx,
                &waker,
                BgEvent::Sent {
                    channel,
                    thread_id: Some(tid),
                    channel_draft: None,
                    thread_draft: Some(draft),
                    result: res,
                },
            );
        });
    }

    pub fn make_task(&mut self, id: String, channel: String) {
        if self.mock {
            let new_task = TaskInfo {
                state: TaskState::Ready,
                owner: None,
                by: None,
                target: None,
                needs: Some(vec![]),
                claim: None,
                blocked: None,
                result: None,
                reason: None,
            };
            if let Some(list) = self.feeds.get_mut(&channel) {
                if let Some(m) = list.iter_mut().find(|m| m.id == id) {
                    m.task = Some(new_task.clone());
                    if !self.tasks.iter().any(|t| t.id == m.id) {
                        self.tasks.insert(0, m.clone());
                    }
                }
            }
            if let Some(detail) = self.threads.get_mut(&id) {
                detail.message.task = Some(new_task);
            }
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let res = client.make_task(&id).map(|_| ());
            Self::emit_from_bg(
                &tx,
                &waker,
                BgEvent::TaskMutated {
                    channel,
                    thread_id: Some(id),
                    result: res,
                },
            );
        });
    }

    pub fn run_task_action(
        &mut self,
        action: TaskAction,
        id: String,
        channel: String,
        reason: Option<String>,
    ) {
        if self.mock {
            let next_state = match action {
                TaskAction::Complete => TaskState::Completed,
                TaskAction::Block => TaskState::Blocked,
                TaskAction::Unblock | TaskAction::Reopen => TaskState::Ready,
                TaskAction::Cancel => TaskState::Canceled,
            };
            let update_msg = |m: &mut Message| {
                if let Some(task) = m.task.as_mut() {
                    task.state = next_state;
                    if action == TaskAction::Block {
                        task.blocked = Some(TaskBlock {
                            kind: "person".into(),
                            reason: reason.clone().unwrap_or_else(|| "Blocked".into()),
                        });
                    } else if matches!(action, TaskAction::Unblock | TaskAction::Reopen | TaskAction::Complete) {
                        task.blocked = None;
                    }
                }
            };
            if let Some(t) = self.tasks.iter_mut().find(|m| m.id == id) {
                update_msg(t);
            }
            if let Some(list) = self.feeds.get_mut(&channel) {
                if let Some(m) = list.iter_mut().find(|m| m.id == id) {
                    update_msg(m);
                }
            }
            if let Some(detail) = self.threads.get_mut(&id) {
                update_msg(&mut detail.message);
            }
            return;
        }
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        thread::spawn(move || {
            let res = client.task_action(action, &id, reason.as_deref());
            Self::emit_from_bg(
                &tx,
                &waker,
                BgEvent::TaskMutated {
                    channel,
                    thread_id: Some(id),
                    result: res,
                },
            );
        });
    }

    pub fn start_message_edit(&mut self, message: &Message, root: String) {
        let Some(revision) = message.revision else {
            return;
        };
        if !message.can_edit || message.deleted || self.edit_pending {
            return;
        }
        self.edit_error = None;
        self.modal = ActiveModal::EditMessage {
            id: message.id.clone(),
            channel: message.channel.clone(),
            root,
            revision,
        };
        self.modal_input = TextEdit::new(message.text.clone());
        self.modal_input.focused = true;
    }

    pub fn close_modal(&mut self) {
        if self.edit_pending || self.dm_pending {
            return;
        }
        if matches!(self.modal, ActiveModal::EditMessage { .. }) {
            self.modal_input = TextEdit::new("");
            self.edit_error = None;
        }
        self.modal = ActiveModal::None;
    }

    pub fn submit_modal(&mut self) {
        let value = self.modal_input.text.trim().to_string();
        match self.modal.clone() {
            ActiveModal::None => {}
            ActiveModal::NewDirectMessage => {
                if let [person] = self.dm_recipients().as_slice() {
                    self.open_dm(&person.id.clone());
                }
            }
            ActiveModal::NewChannel => {
                let name: String = value
                    .to_ascii_lowercase()
                    .replace(' ', "-")
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '/')
                    .collect();
                if !name.is_empty() {
                    if !self.channels.iter().any(|c| c.path == name) {
                        self.channels.push(Channel { path: name.clone(), ..Channel::default() });
                    }
                    self.select_channel(name);
                }
                self.modal = ActiveModal::None;
                self.modal_input = TextEdit::new("");
            }
            ActiveModal::NewTask => {
                if value.is_empty() {
                    return;
                }
                let ch = self.new_task_channel.clone();
                self.modal = ActiveModal::None;
                self.modal_input = TextEdit::new("");
                if self.mock {
                    self.next_mock_id += 1;
                    let id = format!("t{}", self.next_mock_id);
                    let author = self
                        .user
                        .as_ref()
                        .map(|u| u.name.clone())
                        .unwrap_or_else(|| "Max Wiseman".into());
                    let msg = Message {
                        id,
                        channel: ch.clone(),
                        author,
                        agent: None,
                        owner: None,
                        agent_name: None,
                        agent_color: None,
                        avatar: None,
                        avatar_crop: None,
                        text: value,
                        mentions: None,
                        attachments: None,
                        deleted: false,
                        reactions: vec![],
                        task: Some(TaskInfo {
                            state: TaskState::Ready,
                            owner: None,
                            by: None,
                            target: None,
                            needs: Some(vec![]),
                            claim: None,
                            blocked: None,
                            result: None,
                            reason: None,
                        }),
                        created_at: crate::models::now_iso(),
                        edited_at: None,
                        revision: Some(0),
                        can_edit: true,
                        author_handle: None,
                        reply_to: None,
                        reply_count: None,
                    };
                    self.tasks.insert(0, msg.clone());
                    self.feeds.entry(ch).or_default().push(msg);
                } else {
                    let client = self.client.clone();
                    let tx = self.tx.clone();
                    let waker = self.waker.clone();
                    thread::spawn(move || {
                        let res = client.create_task(&ch, &value).map(|_| ());
                        Self::emit_from_bg(
                            &tx,
                            &waker,
                            BgEvent::TaskMutated {
                                channel: ch,
                                thread_id: None,
                                result: res,
                            },
                        );
                    });
                }
            }
            ActiveModal::React { id } => self.add_reaction(id, value),
            ActiveModal::EditMessage { id, channel, root, revision } => {
                if self.edit_pending {
                    return;
                }
                if value.is_empty() {
                    self.edit_error = Some("Write a message before saving.".into());
                    return;
                }
                let value = settle_mentions(&value, self.people_in(&channel));
                if self.mock {
                    let patch = |message: &mut Message| {
                        if message.id == id {
                            message.text.clone_from(&value);
                            message.revision = Some(revision + 1);
                            message.edited_at = Some(crate::models::now_iso());
                        }
                    };
                    if let Some(feed) = self.feeds.get_mut(&channel) {
                        feed.iter_mut().for_each(patch);
                    }
                    self.tasks.iter_mut().for_each(patch);
                    if let Some(thread) = self.threads.get_mut(&root) {
                        patch(&mut thread.message);
                        thread.replies.iter_mut().for_each(patch);
                    }
                    self.close_modal();
                    return;
                }
                self.edit_pending = true;
                self.edit_error = None;
                let client = self.client.clone();
                let tx = self.tx.clone();
                let waker = self.waker.clone();
                thread::spawn(move || {
                    let result = client.edit_message(&id, &value, revision);
                    Self::emit_from_bg(&tx, &waker, BgEvent::MessageEdited {
                        id, channel, root, result,
                    });
                });
            }
            ActiveModal::BlockTask { id, channel } => {
                let reason = if value.is_empty() {
                    "Blocked".to_string()
                } else {
                    value
                };
                self.modal = ActiveModal::None;
                self.modal_input = TextEdit::new("");
                self.run_task_action(TaskAction::Block, id, channel, Some(reason));
            }
        }
    }

    pub fn open_task_count(&self) -> usize {
        self.tasks
            .iter()
            .filter(|m| m.task.as_ref().map(|t| t.state.is_open()).unwrap_or(false))
            .count()
    }

    pub fn ensure_avatar(&mut self, url: &str) {
        if self.mock || url.is_empty() || self.remote_avatars.contains_key(url) || self.avatar_inflight.contains(url) {
            return;
        }
        self.avatar_inflight.insert(url.to_string());
        let client = self.client.clone();
        let tx = self.tx.clone();
        let waker = self.waker.clone();
        let target = url.to_string();
        thread::spawn(move || {
            let pixels = client
                .fetch_bytes(&target)
                .ok()
                .and_then(|bytes| decode_image_bytes(&bytes));
            Self::emit_from_bg(
                &tx,
                &waker,
                BgEvent::AvatarLoaded {
                    url: target,
                    pixels,
                },
            );
        });
    }

    pub fn prefetch_avatars_for_messages(&mut self, msgs: &[Message]) {
        let urls: Vec<String> = msgs.iter().filter_map(|m| m.avatar.clone()).collect();
        for url in urls {
            self.ensure_avatar(&url);
        }
    }

    pub fn apply_channel_order(&mut self) {
        if self.channel_order.is_empty() {
            return;
        }
        let order = &self.channel_order;
        self.channels.sort_by_key(|c| {
            order
                .iter()
                .position(|p| p == &c.path)
                .unwrap_or(usize::MAX)
        });
    }

    pub fn reorder_channel(&mut self, from_path: &str, to_path: &str) {
        self.dragging_channel = None;
        self.drop_hover_channel = None;
        if from_path == to_path {
            return;
        }
        let Some(from_idx) = self.channels.iter().position(|c| c.path == from_path) else {
            return;
        };
        let Some(to_idx) = self.channels.iter().position(|c| c.path == to_path) else {
            return;
        };
        let moved = self.channels.remove(from_idx);
        self.channels.insert(to_idx, moved);
        self.channel_order = self.channels.iter().filter(|c| c.direct_member_id.is_none()).map(|c| c.path.clone()).collect();
        if !self.mock {
            save_session(&SavedSession {
                base_url: self.client.base_url.clone(),
                token: self.client.token.clone(),
                channel_order: self.channel_order.clone(),
                inline_replies: self.inline_replies,
            });
        }
    }

    /// Returns `(start_byte_of_at, query)` for the active `@query` at the end of `text`, if any.
    pub fn mention_query(text: &str) -> Option<(usize, &str)> {
        let bytes = text.as_bytes();
        let mut i = bytes.len();
        while i > 0 {
            let b = bytes[i - 1];
            if b == b'@' {
                let before_ok = i == 1 || bytes[i - 2].is_ascii_whitespace();
                return if before_ok { Some((i - 1, &text[i..])) } else { None };
            }
            if b.is_ascii_whitespace() {
                return None;
            }
            i -= 1;
        }
        None
    }

    fn people_in(&self, path: &str) -> impl Iterator<Item = &Person> {
        let peer = self.channels.iter().find(|c| c.path == path)
            .and_then(|channel| channel.direct_member_id.as_deref());
        let me = self.user.as_ref().map(|user| format!("family:member:{}", user.id));
        self.people.iter().filter(move |person| {
            let owner = person.id.split('+').next();
            peer.is_none() || owner == peer || owner == me.as_deref()
        })
    }

    pub fn mention_suggestions(&self, text: &str, is_thread: bool) -> Vec<Person> {
        let Some((at_pos, query)) = Self::mention_query(text) else {
            return Vec::new();
        };
        if self.mention_dismissed_at == Some(at_pos) {
            return Vec::new();
        }
        let q = query.to_ascii_lowercase();
        let channel = if is_thread {
            self.selected_thread.as_ref().and_then(|id| self.threads.get(id))
                .map_or(&self.active_channel, |thread| &thread.message.channel)
        } else {
            &self.active_channel
        };
        let mut list: Vec<Person> = self.people_in(channel)
            .filter(|p| {
                q.is_empty()
                    || p.name.to_ascii_lowercase().contains(&q)
                    || p.handle.to_ascii_lowercase().contains(&q)
                    || p.display().to_ascii_lowercase().contains(&q)
                    || p.agent
                        .as_deref()
                        .map(|a| crate::models::agent_label(a).to_ascii_lowercase().contains(&q))
                        .unwrap_or(false)
            })
            .cloned()
            .collect();
        // Match the web app: family members first, then agents.
        list.sort_by_key(|p| p.agent.is_some());
        list.truncate(6);
        list
    }

    pub fn insert_mention(&mut self, is_thread: bool, handle: &str) {
        let edit = if is_thread {
            &mut self.thread_composer
        } else {
            &mut self.channel_composer
        };
        if let Some((at_pos, _)) = Self::mention_query(&edit.text) {
            let mut next = edit.text[..at_pos].to_string();
            next.push('@');
            next.push_str(handle);
            next.push(' ');
            let mut updated = TextEdit::new(next);
            updated.focused = true;
            *edit = updated;
        }
        self.mention_highlight = 0;
        self.mention_dismissed_at = None;
    }

    /// Mirrors `planMove` in `apps/web/src/app/dashboard/tasks-view.tsx`.
    pub fn can_drop_task_on_column(&self, task_id: &str, col_key: &str) -> Result<Vec<TaskAction>, String> {
        let Some(task) = self.tasks.iter().find(|m| m.id == task_id) else {
            return Err("Task not found.".into());
        };
        let Some(info) = &task.task else {
            return Err("That isn't a task.".into());
        };
        if col_key == "doing" {
            return Err("In progress is for whoever's working on it. Assign it to an agent instead.".into());
        }
        if info.state == TaskState::Claimed {
            let who = info
                .claim
                .as_ref()
                .and_then(|c| c.actor.as_ref())
                .map(actor_label)
                .unwrap_or_else(|| "Someone".into());
            return Err(format!("{who} is working on this right now."));
        }
        if info.state == TaskState::Completed {
            return Err("Done tasks can't be reopened. Start a new task instead.".into());
        }
        if info.state == TaskState::Waiting && col_key == "done" {
            return Err("This task is waiting on another task to finish first.".into());
        }
        let mut unstick = Vec::new();
        if info.state == TaskState::Blocked {
            unstick.push(TaskAction::Unblock);
        } else if info.state == TaskState::Failed {
            unstick.push(TaskAction::Reopen);
        }
        match col_key {
            "todo" => Ok(unstick),
            "done" => {
                unstick.push(TaskAction::Complete);
                Ok(unstick)
            }
            "blocked" => {
                if matches!(info.state, TaskState::Blocked | TaskState::Failed) {
                    Ok(Vec::new())
                } else {
                    Ok(vec![TaskAction::Block])
                }
            }
            _ => Ok(Vec::new()),
        }
    }

    pub fn drop_task_on_column(&mut self, task_id: &str, col_key: &str) {
        self.dragging_task = None;
        self.drop_hover_col = None;
        let channel = self
            .tasks
            .iter()
            .find(|m| m.id == task_id)
            .map(|m| m.channel.clone())
            .unwrap_or_else(|| self.active_channel.clone());
        match self.can_drop_task_on_column(task_id, col_key) {
            Err(err) => {
                self.task_drag_error = Some(err);
            }
            Ok(actions) => {
                self.task_drag_error = None;
                if actions.len() == 1 && actions[0] == TaskAction::Block {
                    self.modal = ActiveModal::BlockTask {
                        id: task_id.to_string(),
                        channel,
                    };
                    self.modal_input = TextEdit::new("");
                    self.modal_input.focused = true;
                    return;
                }
                for act in actions {
                    self.run_task_action(act, task_id.to_string(), channel.clone(), None);
                }
            }
        }
    }

    /// Drains any completed background events. Returns true if UI state changed.
    pub fn poll_events(&mut self) -> bool {
        let mut changed = false;
        while let Ok(ev) = self.rx.try_recv() {
            changed = true;
            match ev {
                BgEvent::UpdateChecked(Ok(Some(asset))) => self.update_status = UpdateStatus::Ready(asset),
                BgEvent::UpdateChecked(Ok(None)) => self.update_status = UpdateStatus::Current,
                BgEvent::UpdateInstall(Ok(())) => self.update_status = UpdateStatus::Restarting,
                BgEvent::UpdateChecked(Err(err)) | BgEvent::UpdateInstall(Err(err)) => {
                    eprintln!("Family Board update: {err}");
                    self.update_status = UpdateStatus::Failed;
                }
                BgEvent::Restored(Ok(user)) => {
                    let img = user.image.clone();
                    self.auth = AuthPhase::SignedIn(user.id.clone());
                    self.user = Some(user);
                    if let Some(url) = img {
                        self.ensure_avatar(&url);
                    }
                    self.refresh_all();
                    self.start_live_stream();
                }
                BgEvent::Restored(Err(_)) => {
                    self.auth = AuthPhase::SignedOut;
                    self.user = None;
                }
                BgEvent::SignedIn(Ok((token, user))) => {
                    self.auth_busy = false;
                    self.auth_error = None;
                    self.password_edit = SecretInput::new("").single_line();
                    self.client.token = Some(token.clone());
                    save_session(&SavedSession {
                        base_url: self.client.base_url.clone(),
                        token: Some(token),
                        channel_order: self.channel_order.clone(),
                        inline_replies: self.inline_replies,
                    });
                    let img = user.image.clone();
                    self.auth = AuthPhase::SignedIn(user.id.clone());
                    self.user = Some(user);
                    if let Some(url) = img {
                        self.ensure_avatar(&url);
                    }
                    self.refresh_all();
                    self.start_live_stream();
                }
                BgEvent::SignedIn(Err(err)) => {
                    self.auth_busy = false;
                    self.auth_error = Some(err);
                }
                BgEvent::Channels(Ok(mut list)) => {
                    if !list.iter().any(|c| c.path == "general") {
                        list.insert(
                            0,
                            Channel {
                                path: "general".into(),
                                ..Channel::default()
                            },
                        );
                    }
                    for url in list.iter().filter_map(|channel| channel.avatar.as_deref()) {
                        self.ensure_avatar(url);
                    }
                    self.channels = list;
                    self.apply_channel_order();
                    self.status_error = None;
                }
                BgEvent::Channels(Err(err)) => {
                    self.status_error = Some(err);
                }
                BgEvent::Feed { channel, inline, result } => match result {
                    _ if inline != self.inline_replies => {},
                    Ok(mut msgs) => {
                        msgs.sort_by(|a, b| a.created_at.cmp(&b.created_at));
                        self.prefetch_avatars_for_messages(&msgs);
                        self.feeds.insert(channel, msgs);
                        self.status_error = None;
                    }
                    Err(err) => self.status_error = Some(err),
                },
                BgEvent::Thread { id, result } => match result {
                    Ok(detail) => {
                        if let Some(url) = detail.message.avatar.clone() {
                            self.ensure_avatar(&url);
                        }
                        self.prefetch_avatars_for_messages(&detail.replies);
                        self.threads.insert(id, detail);
                    }
                    Err(err) => self.status_error = Some(err),
                },
                BgEvent::Tasks(Ok(list)) => {
                    self.prefetch_avatars_for_messages(&list);
                    self.tasks = list;
                }
                BgEvent::Tasks(Err(err)) => {
                    self.status_error = Some(err);
                }
                BgEvent::DirectMessage(result) => {
                    self.dm_pending = false;
                    match result {
                        Ok(channel) => self.enter_dm(channel),
                        Err(error) => self.dm_error = Some(error),
                    }
                }
                BgEvent::People(Err(error)) => {
                    if self.modal == ActiveModal::NewDirectMessage {
                        self.dm_error = Some(error);
                    }
                }
                BgEvent::People(Ok(list)) => {
                    let urls: Vec<String> = list.iter().filter_map(|p| p.avatar.clone()).collect();
                    self.people = list;
                    for url in urls {
                        self.ensure_avatar(&url);
                    }
                }
                BgEvent::Sent {
                    channel,
                    thread_id,
                    channel_draft,
                    thread_draft,
                    result,
                } => {
                    self.sending = false;
                    match result {
                        Ok(()) => {
                            self.send_error = None;
                            if channel_draft.is_some() && self.channel_drafts.get(&channel) == channel_draft.as_ref() {
                                self.channel_drafts.remove(&channel);
                            }
                            if self.active_channel == channel && channel_draft.as_ref() == Some(&self.channel_composer.text) {
                                self.channel_composer = TextEdit::new("");
                                self.reply_target = None;
                            }
                            self.fetch_feed(&channel);
                            if let Some(tid) = thread_id {
                                self.fetch_thread(&tid);
                            }
                        }
                        Err(err) => match (thread_id, thread_draft) {
                            (Some(tid), Some(draft)) => {
                                // Give the reply back rather than losing what was typed.
                                if self.composing_thread.as_deref() != Some(tid.as_str()) {
                                    self.thread_drafts.entry(tid.clone()).or_insert(draft);
                                } else if self.thread_composer.text.is_empty() {
                                    self.thread_composer = TextEdit::new(draft);
                                }
                                self.thread_error = Some((tid, err));
                            }
                            _ => self.send_error = Some(err),
                        },
                    }
                }
                BgEvent::MessageEdited { id, channel, root, result } => {
                    if !self.edit_pending
                        || !matches!(&self.modal, ActiveModal::EditMessage { id: current, .. } if *current == id)
                    {
                        continue;
                    }
                    self.edit_pending = false;
                    match result {
                        Ok(()) => {
                            self.close_modal();
                            self.fetch_feed(&channel);
                            self.fetch_thread(&root);
                            self.fetch_tasks();
                        }
                        Err(err) => self.edit_error = Some(err),
                    }
                }
                BgEvent::ReactionMutated { id, result } => {
                    if !self.reaction_pending.remove(&id) {
                        continue;
                    }
                    match result {
                        Ok(detail) => {
                            let root = &detail.message;
                            let updated = std::iter::once(root)
                                .chain(&detail.replies)
                                .find(|message| message.id == id);
                            let Some(updated) = updated else {
                                self.reaction_errors.insert(
                                    id,
                                    "Reaction saved. Reload to see the update.".into(),
                                );
                                continue;
                            };
                            // Patch the touched message only: a concurrent live refresh may
                            // already have newer replies or reaction counts on other messages.
                            let patch = |message: &mut Message| {
                                if message.id == updated.id {
                                    message.reactions.clone_from(&updated.reactions);
                                    message.deleted = updated.deleted;
                                }
                            };
                            if let Some(feed) = self.feeds.get_mut(&root.channel) {
                                feed.iter_mut().for_each(patch);
                            }
                            self.tasks.iter_mut().for_each(patch);
                            if let Some(cached) = self.threads.get_mut(&root.id) {
                                patch(&mut cached.message);
                                cached.replies.iter_mut().for_each(patch);
                            }
                        }
                        Err(err) => {
                            self.reaction_errors.insert(id, err);
                        }
                    }
                }
                BgEvent::TaskMutated {
                    channel,
                    thread_id,
                    result,
                } => match result {
                    Ok(()) => {
                        self.fetch_tasks();
                        self.fetch_feed(&channel);
                        if let Some(tid) = thread_id {
                            self.fetch_thread(&tid);
                        }
                    }
                    Err(err) => self.status_error = Some(err),
                },
                BgEvent::LiveStatus(status) => {
                    self.live_status = status;
                }
                BgEvent::LiveTouch {
                    channel,
                    root,
                    channels_changed,
                } => {
                    if let Some(ch) = channel {
                        if self.feeds.contains_key(&ch) || ch == self.active_channel {
                            self.fetch_feed(&ch);
                        }
                    }
                    if let Some(r) = root {
                        if self.selected_thread.as_deref() == Some(r.as_str())
                            || self.threads.contains_key(&r)
                        {
                            self.fetch_thread(&r);
                        }
                    }
                    self.fetch_tasks();
                    if channels_changed {
                        self.fetch_channels();
                    }
                }
                BgEvent::AvatarLoaded { url, pixels } => {
                    if let Some(p) = pixels {
                        self.remote_avatars.insert(url, p);
                    }
                }
            }
        }
        changed
    }
}

#[cfg(test)]
mod reaction_tests {
    use super::*;

    #[test]
    fn mock_root_and_reply_reactions_toggle_without_duplicates() {
        let mut state = AppState::new(true);
        state.set_reaction("7".into(), "👍".into(), false);
        state.set_reaction("7".into(), "👍".into(), false);
        let detail = &state.threads["7"];
        assert_eq!(detail.message.reactions[0].kind, "thumbs_up");
        assert!(detail.message.reactions[0].mine);
        assert_eq!(detail.message.reactions[0].names.len(), 1);
        assert_eq!(
            state.feeds["general"].iter().find(|message| message.id == "7")
                .unwrap().reactions,
            detail.message.reactions,
        );
        state.set_reaction("r1".into(), "👩🏽‍💻".into(), false);
        assert_eq!(state.threads["7"].replies[0].reactions[0].glyph(), "👩🏽‍💻");
        state.set_reaction("r1".into(), "👩🏽‍💻".into(), true);
        assert!(state.threads["7"].replies[0].reactions.is_empty());
        state.set_reaction("7".into(), "👍".into(), true);
        assert!(state.threads["7"].message.reactions.is_empty());
    }

    #[test]
    fn failed_edit_leaves_the_original_and_draft_intact() {
        let mut state = AppState::new(true);
        let original = state.threads["7"].message.clone();
        state.start_message_edit(&original, "7".into());
        state.modal_input = TextEdit::new("A correction");
        state.edit_pending = true;
        state.close_modal();
        assert!(matches!(state.modal, ActiveModal::EditMessage { .. }));
        state.tx.send(BgEvent::MessageEdited {
            id: "7".into(),
            channel: "general".into(),
            root: "7".into(),
            result: Err("This message changed while you were editing.".into()),
        }).unwrap();
        assert!(state.poll_events());
        assert!(!state.edit_pending);
        assert!(matches!(state.modal, ActiveModal::EditMessage { .. }));
        assert_eq!(state.modal_input.text, "A correction");
        assert_eq!(state.threads["7"].message.text, original.text);
        assert!(state.edit_error.is_some());
    }

    #[test]
    fn decodes_old_and_new_message_responses() {
        let mut payload = serde_json::json!({
            "id": "1", "channel": "general", "author": "Test member",
            "text": "A test message", "createdAt": "2026-12-11T12:00:00Z"
        });
        let old = serde_json::from_value::<Message>(payload.clone()).unwrap();
        assert!(!old.deleted);
        assert!(old.reactions.is_empty());
        payload["reactions"] = serde_json::json!([
            {"kind": "heart", "mine": false, "names": ["Another test member"]}
        ]);
        let new = serde_json::from_value::<Message>(payload).unwrap();
        assert_eq!(new.reactions[0].kind, "heart");
        assert_eq!(new.reactions[0].names, ["Another test member"]);
        assert!(!new.reactions[0].mine);
        assert_eq!(new.reactions[0].glyph(), "❤️");
    }

    #[test]
    fn picker_handles_one_multicodepoint_emoji_and_rejects_multiple() {
        let mut state = AppState::new(true);
        state.open_reaction_picker("7".into());
        state.add_reaction("7".into(), "👍❤️".into());
        assert!(state.reaction_picker_error.is_some());
        assert!(state.threads["7"].message.reactions.is_empty());
        state.add_reaction("7".into(), " 🏳️‍🌈 ".into());
        assert!(state.modal == ActiveModal::None);
        assert_eq!(state.threads["7"].message.reactions[0].glyph(), "🏳️‍🌈");
    }
}
