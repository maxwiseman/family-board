use std::collections::HashMap;

use rune::{
    Color, Cursor, Cx, El, Icon, Key, KeyEvent, PayloadHoverPhase, Pixels, ScrollSpec, SurfaceFit,
    SystemMaterial, TextEdit, TextStyle, Tx, auto_grow, col, el, icon, row, secret_input, text,
    text_input,
};
use rune_kit::{Kit, Markdown};

#[derive(Clone, Debug)]
struct ChannelDrag(String);

use crate::avatars::agent_logo_pixels;
use crate::models::{
    LiveStatus, Message, MessageAttachment, OTHER_REACTIONS, Person, TASK_COLUMNS, TOOLBAR_REACTIONS,
    TaskAction, TaskActor, TaskState, actor_label, agent_label, continues, day_label, format_size,
    initials, mention_index, plain_text, render_mentions,
};
use crate::state::{ActiveModal, AppState, AuthPhase, MainView, SettingsTab, UpdateStatus};
use crate::theme::{
    ARROW_UP, BoardTheme, CHECK, CIRCLE_DASHED, CIRCLE_DOT, HAND, HASH, HOUSE, LIST_TODO, LOCK,
    MESSAGE_SQUARE, PAPERCLIP, PLUS, REFRESH, REPLY, SEARCH, SETTINGS, SMILE_PLUS, SPARKLES, X_ICON,
};

pub fn view(s: &AppState, cx: &mut Cx<AppState>) -> El {
    let dark = cx.system_dark();
    let th = BoardTheme::new(dark);
    let kit = th.kit();

    let root = match &s.auth {
        AuthPhase::Restoring => col()
            .key("restoring-root")
            .w_full()
            .h_full()
            .center()
            .gap(12.0)
            .fill(th.sidebar)
            .window_drag()
            .child(brand_mark(&th, 44.0))
            .child(
                text("Connecting to Family Board…")
                    .font(kit.ty.ui)
                    .color(th.muted_fg),
            ),
        AuthPhase::SignedOut => sign_in_view(s, &th, &kit),
        AuthPhase::SignedIn(_) => workspace_view(s, cx, &th, &kit),
    };

    let shell = if s.modal != ActiveModal::None {
        el().key("app-shell")
            .w_full()
            .h_full()
            .child(root)
            .child(modal_overlay(s, &th, &kit))
    } else {
        el().key("app-shell").w_full().h_full().child(root)
    };
    shell.on_pointer_move_local(|s: &mut AppState, _, tx| {
        s.activity();
        tx.live_only();
    })
}

fn brand_mark(th: &BoardTheme, size: f32) -> El {
    let radius = (size * 0.26).round();
    let ico = (size * 0.52).round();
    el().size(size, size)
        .radius(radius)
        .center()
        .fill(th.primary)
        .child(icon(&HOUSE, ico).color(th.primary_fg))
}

// MARK: - Sign-in screen

fn sign_in_view(s: &AppState, th: &BoardTheme, kit: &Kit) -> El {
    let text_field = |key: &'static str,
                      label: &'static str,
                      edit: &TextEdit,
                      placeholder: &'static str,
                      accessor: fn(&mut AppState) -> &mut TextEdit| {
        col()
            .key(format!("field-{key}"))
            .w_full()
            .gap(6.0)
            .child(text(label).font(kit.ty.small_medium).color(th.foreground))
            .child(
                row()
                    .w_full()
                    .h(38.0)
                    .px(12.0)
                    .center_y()
                    .radius(10.0)
                    .fill(th.background)
                    .border(1.0, th.input_border)
                    .no_window_drag()
                    .child(
                        text_input(edit, kit.ty.ui)
                            .key(key)
                            .label(label)
                            .placeholder(placeholder, th.muted_fg)
                            .color(th.foreground)
                            .grow(1.0)
                            .on_edit(accessor)
                            .on_submit(|s: &mut AppState, _| s.submit_sign_in()),
                    ),
            )
    };

    let password_field = col()
        .key("field-signin-password")
        .w_full()
        .gap(6.0)
        .child(text("Password").font(kit.ty.small_medium).color(th.foreground))
        .child(
            row()
                .w_full()
                .h(38.0)
                .px(12.0)
                .center_y()
                .radius(10.0)
                .fill(th.background)
                .border(1.0, th.input_border)
                .no_window_drag()
                .child(
                    secret_input(&s.password_edit, kit.ty.ui)
                        .key("signin-password")
                        .label("Password")
                        .placeholder("••••••••", th.muted_fg)
                        .color(th.foreground)
                        .grow(1.0)
                        .on_secret_edit(|s: &mut AppState| &mut s.password_edit)
                        .on_submit(|s: &mut AppState, _| s.submit_sign_in()),
                ),
        );

    let mut card = col()
        .key("signin-card")
        .w(380.0)
        .padding(28.0)
        .gap(16.0)
        .radius(16.0)
        .fill(th.card)
        .border(1.0, th.border)
        .no_window_drag()
        .child(
            col()
                .w_full()
                .items_center()
                .gap(10.0)
                .pb(4.0)
                .child(brand_mark(th, 48.0))
                .child(
                    text("Family Board")
                        .font(TextStyle::new(22.0, 700.0))
                        .color(th.foreground),
                )
                .child(
                    text("Sign in to your family's board")
                        .font(kit.ty.ui)
                        .color(th.muted_fg),
                ),
        )
        .child(text_field(
            "signin-email",
            "Email",
            &s.email_edit,
            "you@example.com",
            |s| &mut s.email_edit,
        ))
        .child(password_field)
        .child(text_field(
            "signin-server",
            "Server URL",
            &s.server_edit,
            "http://localhost:3000",
            |s| &mut s.server_edit,
        ));

    if let Some(err) = &s.auth_error {
        card = card.child(
            el().key("signin-error")
                .w_full()
                .px(12.0)
                .py(8.0)
                .radius(8.0)
                .fill(th.destructive_bg)
                .child(text(err.clone()).font(kit.ty.small).color(th.destructive).wrap()),
        );
    }

    let can_submit = !s.email_edit.text.trim().is_empty()
        && !s.password_edit.is_empty()
        && !s.auth_busy;

    let sign_in_btn = el()
        .key("signin-submit")
        .w_full()
        .h(38.0)
        .center()
        .radius(10.0)
        .fill(if can_submit { th.primary } else { th.muted })
        .cursor(if can_submit { Cursor::Pointer } else { Cursor::Default })
        .child(
            text(if s.auth_busy { "Signing in…" } else { "Sign in" })
                .font(kit.ty.ui_medium)
                .color(if can_submit { th.primary_fg } else { th.muted_fg }),
        )
        .on_press(|s: &mut AppState| s.submit_sign_in());

    let mock_btn = el()
        .key("signin-mock")
        .w_full()
        .h(34.0)
        .center()
        .radius(10.0)
        .fill(th.background)
        .hover(th.hover)
        .border(1.0, th.border)
        .cursor(Cursor::Pointer)
        .child(
            text("Preview with sample data")
                .font(kit.ty.small_medium)
                .color(th.muted_fg),
        )
        .on_press(|s: &mut AppState| s.load_mock_data());

    col()
        .key("signin-root")
        .w_full()
        .h_full()
        .center()
        .fill(th.sidebar)
        .window_drag()
        .child({
            let card = card.child(sign_in_btn).child(mock_btn);
            // No placeholder otherwise: the card's gap would leave a lopsided bottom edge.
            if matches!(s.update_status, UpdateStatus::Ready(_)) {
                card.child(update_controls(s, th, kit))
            } else {
                card
            }
        })
}

// MARK: - Signed-in Workspace

fn workspace_view(s: &AppState, cx: &Cx<AppState>, th: &BoardTheme, kit: &Kit) -> El {
    // `cx.titlebar_inset()` is > 0 when macOS traffic lights are visible (0 in fullscreen).
    let has_traffic_lights = cx.titlebar_inset() > 0.0;

    let main_panel = match s.view {
        MainView::Board => board_panel(s, th, kit),
        MainView::Tasks => tasks_panel(s, th, kit),
        MainView::Settings => settings_panel(s, th, kit),
    };

    let mut content_row = row()
        .key("content-row")
        .grow(1.0)
        .h_full()
        .min_w(0.0)
        .gap(8.0)
        .child(main_panel);

    if s.view != MainView::Settings {
        if let Some(tid) = &s.selected_thread {
            content_row = content_row.child(thread_panel(s, tid, th, kit));
        }
    }

    row()
        .key("workspace-root")
        .w_full()
        .h_full()
        .system_material(SystemMaterial::Sidebar)
        .padding(8.0)
        .gap(8.0)
        .child(sidebar_view(s, has_traffic_lights, th, kit))
        .child(content_row)
}

// MARK: - Left Sidebar

fn sidebar_view(s: &AppState, has_traffic_lights: bool, th: &BoardTheme, kit: &Kit) -> El {
    let live_color = match s.live_status {
        LiveStatus::Live => th.success,
        LiveStatus::Connecting => th.warning,
        LiveStatus::Offline => th.muted_fg,
    };

    // Traffic lights sit at (16, 18) with height 12 (bottom at 30pt).
    // Root has 8pt top padding; 40pt drag band puts Family Board at 48pt (18pt above & 18pt below lights).
    // All sidebar icons/labels sit at 8pt inside the sidebar (8 + 8 = 16pt, aligned with the red light).
    let traffic_light_drag_band = el()
        .key("sidebar-drag-band")
        .w_full()
        .h(if has_traffic_lights { 40.0 } else { 4.0 })
        .window_drag();

    let header = row()
        .key("sidebar-brand")
        .w_full()
        .px(8.0)
        .pb(6.0)
        .gap(10.0)
        .center_y()
        .window_drag()
        .child(brand_mark(th, 32.0))
        .child(
            col()
                .key("sidebar-brand-text")
                .grow(1.0)
                .min_w(0.0)
                .gap(1.0)
                .child(
                    text("Family Board")
                        .font(kit.ty.ui_medium)
                        .color(th.sidebar_fg)
                        .truncate(),
                )
                .child(
                    row()
                        .key("sidebar-live-row")
                        .gap(5.0)
                        .center_y()
                        .child(el().key("sidebar-live-dot").size(6.0, 6.0).radius(3.0).fill(live_color))
                        .child(
                            text(s.live_status.label())
                                .font(kit.ty.small)
                                .color(th.muted_fg),
                        ),
                ),
        );

    let channels_heading = row()
        .key("sidebar-channels-heading")
        .w_full()
        .px(8.0)
        .pt(12.0)
        .pb(4.0)
        .center_y()
        .justify_between()
        .child(
            text("Channels")
                .font(kit.ty.small_medium)
                .color(th.muted_fg),
        )
        .child(
            el().key("new-channel-btn").label("New channel").help("New channel")
                .size(22.0, 22.0)
                .radius(6.0)
                .center()
                .hover(th.sidebar_hover)
                .cursor(Cursor::Pointer)
                .child(icon(&PLUS, 14.0).color(th.muted_fg))
                .on_press(|s: &mut AppState, tx: &mut Tx| {
                    tx.instant();
                    s.modal = ActiveModal::NewChannel;
                    s.modal_input = TextEdit::new("");
                    s.modal_input.focused = true;
                }),
        );

    let mut channel_list = col().key("sidebar-channels").w_full().gap(2.0);
    for ch in s.channels.iter().filter(|c| c.direct_member_id.is_none()) {
        let active = s.view == MainView::Board && s.active_channel == ch.path;
        let is_dragging = s.dragging_channel.as_deref() == Some(ch.path.as_str());
        let is_drop_target = s.dragging_channel.is_some()
            && !is_dragging
            && s.drop_hover_channel.as_deref() == Some(ch.path.as_str());
        let path = ch.path.clone();
        let drag_path = ch.path.clone();
        let hover_path = ch.path.clone();
        let drop_path = ch.path.clone();
        let mut row_el = row()
            .key(format!("ch-{}", ch.path))
            .w_full()
            .h(32.0)
            .px(8.0)
            .gap(8.0)
            .center_y()
            .radius(8.0)
            .fill(if active { th.sidebar_accent } else { Color::TRANSPARENT })
            .hover(if active { th.sidebar_accent } else { th.sidebar_hover })
            .border(
                1.5,
                if is_drop_target {
                    th.primary_bright
                } else {
                    Color::TRANSPARENT
                },
            )
            .cursor(Cursor::Pointer)
            .no_window_drag()
            .drag_payload(ChannelDrag(drag_path))
            .on_payload_drag_start(|s: &mut AppState, payload, tx: &mut Tx| {
                tx.instant();
                if let Some(ch) = payload.downcast_ref::<ChannelDrag>() {
                    s.dragging_channel = Some(ch.0.clone());
                }
            })
            .on_payload_drag_end(|s: &mut AppState, _, tx: &mut Tx| {
                tx.instant();
                s.dragging_channel = None;
                s.drop_hover_channel = None;
            })
            .accepts_payload(|_: &AppState, payload| payload.is::<ChannelDrag>())
            .on_payload_hover(move |s: &mut AppState, hover, tx: &mut Tx| {
                tx.instant();
                if matches!(hover.phase(), PayloadHoverPhase::Leave) {
                    if s.drop_hover_channel.as_deref() == Some(hover_path.as_str()) {
                        s.drop_hover_channel = None;
                    }
                } else {
                    s.drop_hover_channel = Some(hover_path.clone());
                }
            })
            .on_payload_drop_as::<AppState, ChannelDrag>(move |s, drag, _, tx: &mut Tx| {
                tx.instant();
                s.reorder_channel(&drag.0, &drop_path);
            })
            .child(
                icon(if ch.is_private == Some(true) { &LOCK } else { &HASH }, 15.0).color(if active { th.sidebar_fg } else { th.muted_fg }),
            )
            .child(
                text(ch.display_name().to_owned())
                    .font(if active { kit.ty.ui_medium } else { kit.ty.ui })
                    .color(if active { th.sidebar_fg } else { th.muted_fg })
                    .truncate()
                    .grow(1.0),
            )
            .on_press(move |s: &mut AppState, tx: &mut Tx| {
                tx.instant();
                s.select_channel(path.clone());
            });
        if is_dragging {
            row_el = row_el.opacity(0.35);
        }
        channel_list = channel_list.child(row_el);
    }

    let mut direct_messages = col().key("sidebar-dms").w_full().gap(2.0).child(
        row().w_full().px(8.0).pb(4.0).center_y().justify_between()
            .child(text("Direct messages").font(kit.ty.small_medium).color(th.muted_fg))
            .child(
                el().key("new-dm-btn").size(22.0, 22.0).radius(6.0).center()
                    .label("New direct message").help("New direct message")
                    .hover(th.sidebar_hover).cursor(Cursor::Pointer).no_window_drag()
                    .child(icon(&PLUS, 14.0).color(th.muted_fg))
                    .on_press(|s: &mut AppState, tx: &mut Tx| {
                        tx.instant();
                        s.modal = ActiveModal::NewDirectMessage;
                        s.modal_input = TextEdit::new("");
                        s.modal_input.focused = true;
                        s.dm_error = None;
                        s.fetch_people();
                    }),
            ),
    );
    for dm in s.channels.iter().filter(|c| c.direct_member_id.is_some()) {
        let active = s.view == MainView::Board && s.active_channel == dm.path;
        let path = dm.path.clone();
        direct_messages = direct_messages.child(
            row().key(format!("dm-{}", dm.path))
                // The avatar shares a center and the name an edge with the icon rows above.
                .w_full().h(32.0).pl(5.0).pr(8.0).gap(5.0).center_y().radius(8.0)
                .fill(if active { th.sidebar_accent } else { Color::TRANSPARENT })
                .hover(if active { th.sidebar_accent } else { th.sidebar_hover })
                .cursor(Cursor::Pointer).no_window_drag()
                .child(member_avatar(s, dm.display_name(), dm.avatar.as_deref(), 21.0, th))
                .child(
                    text(dm.display_name().to_owned())
                        .font(if active { kit.ty.ui_medium } else { kit.ty.ui })
                        .color(if active { th.sidebar_fg } else { th.muted_fg })
                        .truncate().grow(1.0),
                )
                .on_press(move |s: &mut AppState| s.select_channel(path.clone())),
        );
    }

    let open_tasks = s.open_task_count();
    let tasks_active = s.view == MainView::Tasks;
    let mut tasks_row = row()
        .key("nav-tasks")
        .w_full()
        .h(32.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(8.0)
        .fill(if tasks_active { th.sidebar_accent } else { Color::TRANSPARENT })
        .hover(if tasks_active { th.sidebar_accent } else { th.sidebar_hover })
        .cursor(Cursor::Pointer)
        .no_window_drag()
        .child(
            icon(&LIST_TODO, 15.0).color(if tasks_active { th.sidebar_fg } else { th.muted_fg }),
        )
        .child(
            text("Tasks")
                .font(if tasks_active { kit.ty.ui_medium } else { kit.ty.ui })
                .color(if tasks_active { th.sidebar_fg } else { th.muted_fg })
                .grow(1.0),
        )
        .on_press(|s: &mut AppState, tx: &mut Tx| {
            tx.instant();
            s.view = MainView::Tasks;
            s.selected_thread = None;
            s.fetch_tasks();
        });
    if open_tasks > 0 {
        tasks_row = tasks_row.child(
            el().key("tasks-badge")
                .px(6.0)
                .py(1.0)
                .radius(999.0)
                .fill(th.sidebar_accent)
                .child(
                    text(open_tasks.to_string())
                        .font(kit.ty.small_medium)
                        .color(th.sidebar_fg),
                ),
        );
    }

    let user_name = s
        .user
        .as_ref()
        .map(|u| u.name.clone())
        .unwrap_or_else(|| "Member".into());
    let user_email = s
        .user
        .as_ref()
        .map(|u| u.email.clone())
        .unwrap_or_default();

    let user_avatar = if let Some(pixels) = s
        .user
        .as_ref()
        .and_then(|u| u.image.as_deref())
        .and_then(|url| s.remote_avatars.get(url))
    {
        el().key("sidebar-user-avatar")
            .size(30.0, 30.0)
            .radius(15.0)
            .clip_rounded(15.0)
            .border(0.5, th.border)
            .pixels_fit(pixels, SurfaceFit::Fill)
    } else {
        el().key("sidebar-user-avatar")
            .size(30.0, 30.0)
            .radius(15.0)
            .clip_rounded(15.0)
            .center()
            .fill(th.sidebar_accent)
            .border(1.0, th.border)
            .child(
                text(initials(&user_name))
                    .font(TextStyle::new(11.5, 600.0))
                    .color(th.sidebar_fg),
            )
    };

    let footer = row()
        .key("sidebar-footer")
        .w_full()
        .px(8.0)
        .py(8.0)
        .gap(8.0)
        .center_y()
        .radius(10.0)
        .hover(th.sidebar_hover)
        .child(user_avatar)
        .child(
            col()
                .key("sidebar-user-info")
                .grow(1.0)
                .min_w(0.0)
                .gap(1.0)
                .child(
                    text(user_name)
                        .font(kit.ty.small_medium)
                        .color(th.sidebar_fg)
                        .truncate(),
                )
                .child(
                    text(user_email)
                        .font(TextStyle::new(11.0, 400.0))
                        .color(th.muted_fg)
                        .truncate(),
                ),
        )
        .child(
            el().key("nav-settings").label("Settings").help("Settings")
                .size(28.0, 28.0)
                .radius(6.0)
                .center()
                .fill(if s.view == MainView::Settings {
                    th.sidebar_accent
                } else {
                    Color::TRANSPARENT
                })
                .hover(th.sidebar_hover)
                .cursor(Cursor::Pointer)
                .child(icon(&SETTINGS, 16.0).color(th.muted_fg))
                .on_press(|s: &mut AppState, tx: &mut Tx| {
                    tx.instant();
                    s.view = MainView::Settings;
                    s.selected_thread = None;
                }),
        );

    col()
        .key("sidebar")
        .w(232.0)
        .h_full()
        .gap(2.0)
        .child(traffic_light_drag_band)
        .child(header)
        .child(channels_heading)
        .child(
            col()
                .key("sidebar-scroll")
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .gap(12.0)
                .window_drag()
                .scroll(ScrollSpec { stick_bottom: false })
                .child(channel_list)
                .child(direct_messages)
                .child(
                    col()
                        .key("sidebar-work")
                        .w_full()
                        .gap(4.0)
                        .child(
                            row().key("sidebar-work-heading").w_full().h(22.0).px(8.0).center_y().child(
                                text("Work")
                                    .font(kit.ty.small_medium)
                                    .color(th.muted_fg),
                            ),
                        )
                        .child(tasks_row),
                ),
        )
        .child(if matches!(s.update_status, UpdateStatus::Ready(_)) {
            el().key("sidebar-update-ready")
                .w_full().h(34.0).center().radius(8.0)
                .fill(th.primary).cursor(Cursor::Pointer)
                .child(text("Update ready").font(kit.ty.small_medium).color(th.primary_fg))
                .on_press(|s: &mut AppState| {
                    s.view = MainView::Settings;
                    s.settings_tab = SettingsTab::Updates;
                })
        } else {
            el()
        })
        .child(footer)
}

// MARK: - Panel Container Helper

fn panel_shell(key: &'static str, th: &BoardTheme) -> El {
    col()
        .key(key)
        .h_full()
        .min_h(0.0)
        .min_w(0.0)
        .radius(16.0)
        .fill(th.background)
        .border(1.0, th.border)
        .clip_rounded(16.0)
}

fn header_pill(th: &BoardTheme, _kit: &Kit, prefix: Option<&'static Icon>, title: &str) -> El {
    let mut pill = row()
        .h(32.0)
        .max_w(420.0)
        .min_w(0.0)
        .px(13.0)
        .gap(5.0)
        .center_y()
        .radius(999.0)
        .fill(th.muted);
    if let Some(prefix) = prefix {
        pill = pill.child(icon(prefix, 15.0).color(th.muted_fg));
    }
    pill.child(
        text(title.to_string())
            .font(TextStyle::new(14.5, 600.0))
            .color(th.foreground)
            .truncate(),
    )
}

// MARK: - Channel Board Panel

fn board_panel(s: &AppState, th: &BoardTheme, kit: &Kit) -> El {
    let title = s.channel_name(&s.active_channel);
    let direct = s.is_dm(&s.active_channel);
    let label = s.conversation_label(&s.active_channel);
    let prefix = if direct {
        None
    } else if s.is_private(&s.active_channel) {
        Some(&LOCK)
    } else {
        Some(&HASH)
    };
    let search_box = row()
        .key("search-box")
        .w(200.0)
        .h(32.0)
        .px(10.0)
        .gap(6.0)
        .center_y()
        .radius(999.0)
        .fill(th.muted_soft)
        .border(1.0, th.border)
        .no_window_drag()
        .child(icon(&SEARCH, 14.0).color(th.muted_fg))
        .child(
            text_input(&s.search_edit, kit.ty.small)
                .key("channel-search")
                .label("Search")
                .placeholder("Search", th.muted_fg)
                .color(th.foreground)
                .grow(1.0)
                .on_edit(|s: &mut AppState| &mut s.search_edit),
        );

    let refresh_btn = el().key("board-refresh").label("Refresh").help("Refresh")
        .size(32.0, 32.0)
        .radius(8.0)
        .center()
        .hover(th.hover)
        .cursor(Cursor::Pointer)
        .no_window_drag()
        .child(icon(&REFRESH, 15.0).color(th.muted_fg))
        .on_press(|s: &mut AppState| s.refresh_all());

    let header = col()
        .key("board-header")
        .w_full()
        .child(
            row()
                .w_full()
                .h(52.0)
                .px(16.0)
                .center_y()
                .justify_between()
                .window_drag()
                .child(header_pill(th, kit, prefix, title))
                .child(row().gap(6.0).center_y().child(search_box).child(refresh_btn)),
        )
        .child(el().w_full().h(1.0).fill(th.border));

    let needle = s.search_edit.text.trim().to_ascii_lowercase();
    let empty_vec = Vec::new();
    let all_messages = s.feeds.get(&s.active_channel).unwrap_or(&empty_vec);
    let visible: Vec<&Message> = all_messages
        .iter()
        .filter(|m| {
            needle.is_empty()
                || m.text.to_ascii_lowercase().contains(&needle)
                || m.author.to_ascii_lowercase().contains(&needle)
                || m.sender_name().to_ascii_lowercase().contains(&needle)
        })
        .collect();

    // Extra bottom padding (84pt) lets the last message scroll clear above the floating composer,
    // while messages disappear smoothly behind the composer as you scroll up.
    let mut feed_col = col()
        .key(format!("feed-content-{}", s.active_channel))
        .w_full()
        .px(16.0)
        .pt(20.0)
        .pb(if s.reply_target.is_some() { 119.0 } else { 84.0 })
        .gap(2.0);

    feed_col = feed_col.child(
        col()
            .key(format!("intro-{}", s.active_channel))
            .w_full()
            .px(10.0)
            .pb(16.0)
            .gap(4.0)
            .child(
                text(label.clone())
                    .font(TextStyle::new(22.0, 700.0))
                    .color(th.foreground),
            )
            .child(
                text(if direct {
                    format!("Only you, {title}, and the assistants connected to either account can read and reply.")
                } else {
                    format!("This is the very beginning of the {label} channel.")
                })
                .wrap()
                .font(kit.ty.ui)
                .color(th.muted_fg),
            ),
    );

    let mut last_day: Option<String> = None;
    let mut prev_msg: Option<&Message> = None;

    for msg in &visible {
        let day = msg.day_key();
        if last_day.as_deref() != Some(day.as_str()) {
            feed_col = feed_col.child(day_divider(&day, &day_label(&day), th, kit));
            last_day = Some(day);
            prev_msg = None;
        }
        let compact = prev_msg.is_some_and(|previous| continues(previous, msg));
        let active = s.selected_thread.as_deref() == Some(msg.id.as_str());
        feed_col = feed_col.child(message_row(msg, compact, active, true, s, th, kit));
        prev_msg = Some(msg);
    }

    if visible.is_empty() && !needle.is_empty() {
        feed_col = feed_col.child(
            col()
                .key("search-empty")
                .w_full()
                .py(40.0)
                .center()
                .gap(4.0)
                .child(
                    text("No matching messages")
                        .font(kit.ty.ui_medium)
                        .color(th.foreground),
                )
                .child(
                    text("Try a different search term.")
                        .font(kit.ty.small)
                        .color(th.muted_fg),
                ),
        );
    }

    let scroll_area = col()
        .key(format!("feed-scroll-{}", s.active_channel))
        .w_full()
        .h_full()
        .scroll(ScrollSpec::stick_bottom())
        .child(feed_col);

    let mentions = s.mention_suggestions(&s.channel_composer.text, false);
    let reply_banner = s.reply_target.as_ref().map(|(_, label)| {
        row().key("inline-reply-banner").center_y().justify_between().mx(22.0).px(9.0)
            .radius(8.0).fill(th.card).border(1.0, th.border)
            .child(text(format!("Replying to {label}")).font(kit.ty.small_medium).color(th.foreground))
            .child(el().key("cancel-inline-reply").size(26.0, 26.0).center()
                .cursor(Cursor::Pointer).label("Cancel reply")
                .child(icon(&X_ICON, 14.0).color(th.muted_fg))
                .on_press(|s: &mut AppState, tx: &mut Tx| {
                    if s.sending { return; }
                    s.reply_target = None;
                    tx.instant();
                    tx.focus("channel-composer", true);
                }))
    });
    let floating_composer = col()
        .key("channel-composer-overlay")
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .justify_end()
        .child(reply_banner.unwrap_or_else(el))
        .child(composer_view(
            "channel-composer",
            &format!("Message {label}"),
            &s.channel_composer,
            s.sending,
            s.send_error.as_deref(),
            &mentions,
            s.mention_highlight,
            false,
            &s.remote_avatars,
            |s| &mut s.channel_composer,
            |s| s.send_channel_message(),
            th,
            kit,
        ));

    let body_stack = el()
        .key("board-body-stack")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .child(scroll_area)
        .child(floating_composer);

    panel_shell("panel-board", th)
        .grow(1.0)
        .child(header)
        .child(body_stack)
}

fn day_divider(day_key: &str, label: &str, th: &BoardTheme, kit: &Kit) -> El {
    row()
        .key(format!("day-{day_key}"))
        .w_full()
        .py(10.0)
        .px(10.0)
        .gap(10.0)
        .center_y()
        .child(el().grow(1.0).h(1.0).fill(th.border))
        .child(
            el().px(10.0)
                .py(2.0)
                .radius(999.0)
                .fill(th.muted_soft)
                .child(
                    text(label.to_string())
                        .font(kit.ty.small_medium)
                        .color(th.muted_fg),
                ),
        )
        .child(el().grow(1.0).h(1.0).fill(th.border))
}

fn remote_avatar(pixels: &Pixels, size: f32, circle: bool, border: Option<Color>) -> El {
    let avatar = el().size(size, size);
    if !circle {
        return avatar.pixels_fit(pixels, SurfaceFit::Fit);
    }
    let radius = size / 2.0;
    let avatar = avatar
        .radius(radius)
        .clip_rounded(radius)
        .pixels_fit(pixels, SurfaceFit::Fill);
    match border {
        Some(color) => avatar.border(0.5, color),
        None => avatar,
    }
}

fn member_avatar(s: &AppState, name: &str, avatar: Option<&str>, size: f32, th: &BoardTheme) -> El {
    if let Some(image) = avatar.and_then(|url| s.remote_avatars.get(url)) {
        return remote_avatar(image, size, true, Some(th.border));
    }
    el().size(size, size).radius(size / 2.0).center().fill(th.muted)
        .child(text(initials(name)).font(TextStyle::new(size * 0.42, 500.0)).color(th.muted_fg))
}

fn actor_avatar(actor: &TaskActor, size: f32, s: &AppState, th: &BoardTheme) -> El {
    let person = s.people.iter().find(|person| person.id == actor.id);
    let avatar = person.and_then(|person| person.avatar.as_deref());
    if actor.agent != Some(true) {
        return member_avatar(s, &actor.name, avatar, size, th);
    }
    if let Some(pixels) = avatar.and_then(|url| s.remote_avatars.get(url)) {
        let crop = person.is_none_or(|person| person.avatar_crop != Some(false));
        return remote_avatar(pixels, size, crop, None);
    }
    let circle = el().size(size, size).radius(size / 2.0).clip_rounded(size / 2.0);
    match agent_logo_pixels(&actor.name, actor.display_name.as_deref()) {
        Some(pixels) => circle.pixels(pixels),
        None => circle.center().fill(th.muted)
            .child(icon(&SPARKLES, size * 0.5).color(th.agent_color(&actor.name, None))),
    }
}

fn sender_avatar(
    msg: &Message,
    size: f32,
    remote: &HashMap<String, Pixels>,
    th: &BoardTheme,
) -> El {
    let radius = size / 2.0;
    if let Some(pixels) = msg.avatar.as_deref().and_then(|url| remote.get(url)) {
        return remote_avatar(
            pixels,
            size,
            msg.agent.is_none() || msg.avatar_crop != Some(false),
            Some(th.border),
        );
    }
    if let Some(agent) = &msg.agent {
        if let Some(pixels) = agent_logo_pixels(agent, msg.agent_name.as_deref()) {
            return el()
                .size(size, size)
                .radius(radius)
                .clip_rounded(radius)
                .border(0.5, th.border)
                .pixels(pixels);
        }
        let color = th.agent_color(agent, msg.agent_color);
        return el()
            .size(size, size)
            .radius(radius)
            .clip_rounded(radius)
            .center()
            .fill(th.muted)
            .border(0.5, th.border)
            .child(icon(&SPARKLES, size * 0.48).color(color));
    }
    let font_size = (size * 0.38).clamp(8.0, 14.0);
    el().size(size, size)
        .radius(radius)
        .clip_rounded(radius)
        .center()
        .fill(th.muted)
        .border(0.5, th.border)
        .child(
            text(initials(&msg.author))
                .font(TextStyle::new(font_size, 600.0))
                .color(th.muted_fg),
        )
}

/// One color per task state, shared with the web and iOS apps: a soft fill and its ink.
fn task_colors(state: TaskState, th: &BoardTheme) -> (Color, Color) {
    match state {
        TaskState::Claimed => (th.primary_bright.alpha(0.14), th.primary_bright),
        TaskState::Blocked => (th.warning_bg, th.warning),
        TaskState::Failed => (th.destructive_bg, th.destructive),
        TaskState::Completed => (th.success_bg, th.success),
        TaskState::Waiting | TaskState::Ready | TaskState::Canceled => (th.muted, th.muted_fg),
    }
}

fn task_badge(state: TaskState, th: &BoardTheme) -> El {
    let (bg, fg) = task_colors(state, th);
    el().px(7.0)
        .py(2.0)
        .radius(999.0)
        .fill(bg)
        .child(text(state.label()).font(TextStyle::new(11.0, 500.0)).color(fg))
}

fn message_reactions(msg: &Message, s: &AppState, th: &BoardTheme, kit: &Kit) -> El {
    let pending = s.reaction_pending.contains(&msg.id);
    let mut badges = row()
        .key(format!("reactions-{}", msg.id))
        .w_full()
        .flex_wrap()
        .gap(5.0)
        .center_y();
    for reaction in msg.reactions.iter().filter(|item| !item.names.is_empty()) {
        let glyph = reaction.glyph();
        let caption = format!("{glyph} {}", reaction.names.len());
        let mine = reaction.mine;
        let action = if mine { "Remove" } else { "Add" };
        let help = format!("{action} {glyph} reaction · {}", reaction.names.join(", "));
        let mut button = el()
            .key(format!("reaction-{}-{}", msg.id, reaction.kind))
            .px(7.0)
            .h(25.0)
            .radius(9.0)
            .center()
            .fill(if mine { th.primary_bright.alpha(0.12) } else { Color::TRANSPARENT })
            .border(1.0, if mine { th.primary_bright } else { th.border })
            .label(help.clone())
            .help(help)
            .child(text(caption).font(kit.ty.small_medium).color(th.foreground));
        if !pending {
            let id = msg.id.clone();
            let kind = reaction.kind.clone();
            button = button.hover(if mine { th.primary_bright.alpha(0.18) } else { th.hover }).cursor(Cursor::Pointer)
                .on_press(move |s: &mut AppState, tx: &mut Tx| {
                    tx.instant();
                    s.set_reaction(id.clone(), kind.clone(), mine);
                });
        }
        badges = badges.child(button);
    }
    let mut reactions = col().gap(3.0);
    if msg.reactions.iter().any(|item| !item.names.is_empty()) {
        reactions = reactions.child(badges);
    }
    if let Some(error) = s.reaction_errors.get(&msg.id) {
        reactions = reactions.child(text(error).font(kit.ty.small).color(th.destructive).wrap());
    }
    reactions
}

/// Says a file is attached. Opening it still needs the web or iPhone app.
fn attachment_chip(file: &MessageAttachment, th: &BoardTheme, kit: &Kit) -> El {
    row().child(
        row()
            .key(format!("attachment-{}", file.id))
            .max_w(320.0)
            .min_w(0.0)
            .px(10.0)
            .py(7.0)
            .gap(8.0)
            .center_y()
            .radius(10.0)
            .fill(th.muted_soft)
            .border(1.0, th.border)
            .help("Open Family Board on the web to download this file")
            .child(icon(&PAPERCLIP, 14.0).color(th.muted_fg))
            .child(text(file.name.clone()).font(kit.ty.small_medium).color(th.foreground).truncate())
            .child(text(format_size(file.size)).font(kit.ty.small).color(th.muted_fg)),
    )
}

fn message_row(
    msg: &Message,
    compact: bool,
    active: bool,
    allow_open_thread: bool,
    s: &AppState,
    th: &BoardTheme,
    kit: &Kit,
) -> El {
    let hover_key = format!("{}-{}", if allow_open_thread { "feed" } else { "thread" }, msg.id);
    let hovered = s.hovered_message.as_deref() == Some(hover_key.as_str());
    let mut content = col()
        .key(format!("msg-content-{}", msg.id))
        .grow(1.0)
        .min_w(0.0)
        .gap(3.0);

    if let Some(parent) = &msg.reply_to {
        let label = parent.handle.as_ref().map(|h| format!("@{h}")).unwrap_or_else(|| "an earlier message".into());
        content = content.child(text(format!("↪ In reply to {label}")).font(kit.ty.small).color(th.muted_fg));
    }
    if !compact {
        let name_color = msg
            .agent
            .as_deref()
            .map(|a| th.agent_color(a, msg.agent_color))
            .unwrap_or(th.foreground);
        let mut meta = row().key(format!("msg-meta-{}", msg.id)).gap(6.0).center_y();
        meta = meta.child(
            text(msg.sender_name())
                .font(kit.ty.ui_medium)
                .color(name_color),
        );
        if let Some(owner) = &msg.owner {
            meta = meta.child(
                text(format!("via {owner}"))
                    .font(kit.ty.small)
                    .color(th.muted_fg),
            );
        }
        let ts = msg.display_time();
        if !ts.is_empty() {
            meta = meta.child(text(ts).font(TextStyle::new(11.0, 400.0)).color(th.muted_fg));
        }
        if let Some(task) = &msg.task {
            meta = meta.child(task_badge(task.state, th));
        }
        content = content.child(meta);
    }

    if msg.deleted {
        let label = if msg.text.is_empty() { "This message was deleted." } else { &msg.text };
        content = content.child(text(label.to_string()).font(kit.ty.ui).color(th.muted_fg));
    } else if !msg.text.is_empty() {
        let (rendered, mentions) = render_mentions(&msg.text, msg.mentions.as_ref());
        let mut markdown = Markdown::new(&rendered).selectable(true);
        if !mentions.is_empty() {
            let paint: Vec<_> = mentions.iter().map(|mention| {
                let (ink, fill) = if let Some(c) = mention.agent_color {
                    let (l, fill, fill_chroma) = if th.dark { (0.87, 0.29, 0.075_f32) } else { (0.39, 0.93, 0.045_f32) };
                    (rune::oklch(l, c.chroma, c.hue), rune::oklch(fill, c.chroma.min(fill_chroma), c.hue))
                } else {
                    (th.primary_bright, th.mention_fill)
                };
                rune::PillStyle::new()
                    .fg(ink)
                    .bg(fill)
                    .radius(5.0)
                    .pad_x(4.0)
            }).collect();
            let labels: Vec<_> = mentions.iter().map(|mention| {
                let kind = agent_label(&mention.name);
                let name = mention.display_name.as_ref().map(|name| format!("{name} from {kind}")).unwrap_or(kind);
                match &mention.owner {
                    Some(owner) => format!("{name}, {owner}'s assistant"),
                    None => name,
                }
            }).collect();
            let paint_key: Vec<_> = mentions.iter().map(|mention| mention.agent_color.map(|c| (c.hue.to_bits(), c.chroma.to_bits()))).collect();
            markdown = markdown
                .link_pill_key((th.dark, paint_key))
                .link_pill(move |url| Some((*paint.get(mention_index(url)?)?, None)))
                // Rune only registers tooltip hit targets when a link handler is present.
                .on_link_hover(|_: &mut AppState, _, _, _| {})
                .link_help_key(&labels)
                .link_help(move |url| labels.get(mention_index(url)?).cloned());
        }
        content = content.child(markdown.build(kit).key(format!("md-{}", msg.id)));
    }

    for file in msg.attachments.iter().flatten().filter(|_| !msg.deleted) {
        content = content.child(attachment_chip(file, th, kit));
    }

    if msg.edited_at.is_some() && !msg.deleted {
        content = content.child(
            text("edited")
                .key(format!("msg-edited-{}", msg.id))
                .font(kit.ty.small)
                .color(th.muted_fg),
        );
    }

    if !msg.deleted
        && (msg.reactions.iter().any(|item| !item.names.is_empty())
            || s.reaction_errors.contains_key(&msg.id))
    {
        content = content.child(message_reactions(msg, s, th, kit));
    }

    if allow_open_thread {
        if let Some(replies) = msg.reply_count {
            if replies > 0 {
                let id = msg.id.clone();
                let label = if replies == 1 {
                    "1 reply".to_string()
                } else {
                    format!("{replies} replies")
                };
                content = content.child(
                    el().key(format!("replies-{}", msg.id))
                        .pt(2.0)
                        .cursor(Cursor::Pointer)
                        .child(
                            text(label)
                                .font(kit.ty.small_medium)
                                .color(th.primary_bright),
                        )
                        .on_press(move |s: &mut AppState, tx: &mut Tx| {
                            tx.instant();
                            if !s.inline_replies { s.open_thread(id.clone()); }
                            else if let Some(message) = s.feeds.get(&s.active_channel)
                                .and_then(|feed| feed.iter().find(|m| m.id == id)).cloned() {
                                s.reply_from_feed(&message);
                                tx.focus("channel-composer", true);
                            }
                        }),
                );
            }
        }
    }

    let left_slot = if compact {
        el().key(format!("msg-spacer-{}", msg.id)).w(34.0).h(1.0)
    } else {
        el().key(format!("msg-avatar-{}", msg.id))
            .pt(2.0)
            .child(sender_avatar(msg, 34.0, &s.remote_avatars, th))
    };

    let base_row = row()
        .key(format!("msg-inner-{}", msg.id))
        .w_full()
        .px(10.0)
        .pt(if compact { 2.0 } else { 8.0 })
        .pb(4.0)
        .gap(12.0)
        .radius(12.0)
        .fill(if active {
            th.muted_soft
        } else if hovered {
            th.hover
        } else {
            Color::TRANSPARENT
        })
        .child(left_slot)
        .child(content);

    let mut wrapper = el()
        .key(format!("msg-{}", msg.id))
        .w_full()
        .child(base_row);

    if allow_open_thread || !msg.deleted {
        let hover_id = hover_key;
        wrapper = wrapper.on_hover_change(move |s: &mut AppState, is_over, tx: &mut Tx| {
            tx.instant();
            if is_over {
                s.hovered_message = Some(hover_id.clone());
            } else if s.hovered_message.as_deref() == Some(hover_id.as_str()) {
                s.hovered_message = None;
            }
        });

        let can_edit = !msg.deleted && msg.can_edit && msg.revision.is_some();
        if hovered && (can_edit || allow_open_thread || !s.reaction_pending.contains(&msg.id)) {
            let mut action_bar = row()
                .key(format!("msg-actions-{}", msg.id))
                // Make padding and inter-button gaps participate in the parent's hover chain.
                // Scroll input still belongs to the chat viewport.
                .hit()
                .wheel_passes_below()
                .padding(3.0)
                .gap(2.0)
                .center_y()
                .radius(9.0)
                .fill(th.card)
                .border(1.0, th.border)
                .shadow(4.0, 12.0, Color { r: 0.0, g: 0.0, b: 0.0, a: if th.dark { 0.4 } else { 0.12 } });
            if !msg.deleted && !s.reaction_pending.contains(&msg.id) {
                for &(glyph, label) in TOOLBAR_REACTIONS {
                    let mine = msg.reactions.iter().any(|reaction| {
                        reaction.mine && reaction.glyph() == glyph
                    });
                    let action = if mine { "Remove" } else { "Add" };
                    let help = format!("{action} {label} reaction");
                    let id = msg.id.clone();
                    action_bar = action_bar.child(
                        el().key(format!("quick-reaction-{}-{glyph}", msg.id))
                            .size(26.0, 26.0)
                            .radius(6.0)
                            .center()
                            .fill(if mine { th.primary_bright.alpha(0.12) } else { Color::TRANSPARENT })
                            .border(1.0, if mine { th.primary_bright } else { Color::TRANSPARENT })
                            .hover(if mine { th.primary_bright.alpha(0.18) } else { th.hover })
                            .cursor(Cursor::Pointer)
                            .label(help.clone())
                            .help(help)
                            .child(text(glyph).font(kit.ty.ui).color(th.foreground))
                            .on_press(move |s: &mut AppState, tx: &mut Tx| {
                                tx.instant();
                                s.set_reaction(id.clone(), glyph.into(), mine);
                            }),
                    );
                }
                let id = msg.id.clone();
                action_bar = action_bar.child(
                    el().key(format!("msg-react-btn-{}", msg.id))
                        .size(26.0, 26.0)
                        .radius(6.0)
                        .center()
                        .hover(th.hover)
                        .cursor(Cursor::Pointer)
                        .label("Add reaction")
                        .help("Add reaction")
                        .child(icon(&SMILE_PLUS, 15.0).color(th.foreground))
                        .on_press(move |s: &mut AppState, tx: &mut Tx| {
                            tx.instant();
                            s.open_reaction_picker(id.clone());
                            tx.focus("modal-input", true);
                        }),
                );
            }
            if can_edit {
                let message = msg.clone();
                let root = if allow_open_thread {
                    msg.reply_to.as_ref().map(|parent| parent.id.clone()).unwrap_or_else(|| msg.id.clone())
                } else {
                    s.selected_thread.clone().unwrap_or_else(|| msg.id.clone())
                };
                action_bar = action_bar.child(
                    el().key(format!("msg-edit-btn-{}", msg.id))
                        .h(26.0)
                        .px(7.0)
                        .radius(6.0)
                        .center()
                        .hover(th.hover)
                        .cursor(Cursor::Pointer)
                        .label("Edit message")
                        .help("Edit message")
                        .child(text("Edit").font(kit.ty.small_medium).color(th.foreground))
                        .on_press(move |s: &mut AppState, tx: &mut Tx| {
                            tx.instant();
                            s.start_message_edit(&message, root.clone());
                            tx.focus("modal-input", true);
                        }),
                );
            }
            if allow_open_thread && !msg.deleted {
                let reply_message = msg.clone();
                action_bar = action_bar.child(
                    el().key(format!("msg-reply-btn-{}", msg.id)).label("Reply").help("Reply")
                        .size(26.0, 26.0)
                        .radius(6.0)
                        .center()
                        .hover(th.hover)
                        .cursor(Cursor::Pointer)
                        .child(icon(&REPLY, 15.0).color(th.foreground))
                        .on_press(move |s: &mut AppState, tx: &mut Tx| {
                            tx.instant();
                            s.reply_from_feed(&reply_message);
                            if s.inline_replies { tx.focus("channel-composer", true); }
                        }),
                );
            }

            if allow_open_thread && msg.task.is_none() && msg.reply_to.is_none() && !msg.deleted {
                let task_id = msg.id.clone();
                let task_ch = msg.channel.clone();
                action_bar = action_bar.child(
                    el().key(format!("msg-task-btn-{}", msg.id)).label("Make task").help("Make task")
                        .size(26.0, 26.0)
                        .radius(6.0)
                        .center()
                        .hover(th.hover)
                        .cursor(Cursor::Pointer)
                        .child(icon(&LIST_TODO, 15.0).color(th.muted_fg))
                        .on_press(move |s: &mut AppState, tx: &mut Tx| {
                            tx.instant();
                            s.make_task(task_id.clone(), task_ch.clone());
                        }),
                );
            }

            wrapper = wrapper.child(
                row()
                    .key(format!("msg-actions-pos-{}", msg.id))
                    // The 34-point toolbar straddles the row’s top edge.
                    .absolute(0.0, -17.0)
                    .w_full()
                    .pr(12.0)
                    .justify_end()
                    .child(action_bar),
            );
        }
    }

    wrapper
}

fn composer_view(
    key: &'static str,
    placeholder: &str,
    edit: &TextEdit,
    sending: bool,
    error: Option<&str>,
    mentions: &[Person],
    mention_highlight: usize,
    is_thread: bool,
    remote: &HashMap<String, Pixels>,
    accessor: fn(&mut AppState) -> &mut TextEdit,
    on_send: fn(&mut AppState),
    th: &BoardTheme,
    kit: &Kit,
) -> El {
    let can_send = !sending && !edit.text.trim().is_empty();

    let send_btn = el()
        .key(format!("{key}-send"))
        .label("Send")
        .help("Send")
        .size(30.0, 30.0)
        .radius(15.0)
        .center()
        .fill(if can_send { th.primary } else { th.muted })
        .cursor(if can_send { Cursor::Pointer } else { Cursor::Default })
        .child(icon(&ARROW_UP, 16.0).color(if can_send { th.primary_fg } else { th.muted_fg }))
        .on_press(move |s: &mut AppState, tx: &mut Tx| {
            tx.instant();
            on_send(s);
        });

    // Auto-growing multiline input (1 to 6 lines, then scrolls internally) with zero extra vertical
    // padding so the 1-line state is an exact 42pt concentric pill (r=21 around 30px circular buttons).
    let raw_input = text_input(edit, kit.ty.ui)
        .key(key)
        .label(placeholder.to_string())
        .placeholder(placeholder.to_string(), th.muted_fg)
        .color(th.foreground)
        .w_full()
        .on_edit(accessor)
        .on_key_preview(move |s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
            let text_now = if is_thread {
                s.thread_composer.text.clone()
            } else {
                s.channel_composer.text.clone()
            };
            let matches = s.mention_suggestions(&text_now, is_thread);
            if !matches.is_empty() {
                match ev.key {
                    Key::Down => {
                        tx.instant();
                        s.mention_highlight = (s.mention_highlight + 1) % matches.len();
                        return true;
                    }
                    Key::Up => {
                        tx.instant();
                        s.mention_highlight =
                            (s.mention_highlight + matches.len() - 1) % matches.len();
                        return true;
                    }
                    Key::Tab => {
                        tx.instant();
                        let idx = s.mention_highlight.min(matches.len() - 1);
                        let handle = matches[idx].handle.clone();
                        s.insert_mention(is_thread, &handle);
                        return true;
                    }
                    Key::Enter if !ev.mods.shift => {
                        tx.instant();
                        let idx = s.mention_highlight.min(matches.len() - 1);
                        let handle = matches[idx].handle.clone();
                        s.insert_mention(is_thread, &handle);
                        return true;
                    }
                    Key::Escape => {
                        tx.instant();
                        if let Some((at_pos, _)) = AppState::mention_query(&text_now) {
                            s.mention_dismissed_at = Some(at_pos);
                        }
                        return true;
                    }
                    _ => {}
                }
            }
            if matches!(ev.key, Key::Enter) && !ev.mods.shift {
                tx.instant();
                on_send(s);
                return true;
            }
            false
        });
    let editor = auto_grow(raw_input, 1, 6)
        .key(format!("{key}-grow"))
        .grow(1.0)
        .min_w(0.0);

    // Exact concentric pill: 30px circular buttons (r=15) + 6px inset => 42px height, r=21.
    let box_el = row()
        .key(format!("{key}-box"))
        .w_full()
        .min_h(42.0)
        .px(6.0)
        .py(6.0)
        .gap(8.0)
        .items_end()
        .radius(21.0)
        .fill(th.card)
        .border(1.0, th.input_border)
        .shadow(6.0, 18.0, Color { r: 0.0, g: 0.0, b: 0.0, a: if th.dark { 0.35 } else { 0.08 } })
        .child(
            el().key(format!("{key}-input-wrap"))
                .grow(1.0)
                .min_w(0.0)
                .pl(10.0)
                .py(5.0)
                .child(editor),
        )
        .child(send_btn);

    let mut wrapper = col()
        .key(format!("{key}-wrap"))
        .w_full()
        .px(14.0)
        .pb(14.0)
        .gap(8.0);

    // Vertical popup card matching apps/web/src/app/dashboard/mentions.tsx (w-72, rounded-2xl, p-1).
    if !mentions.is_empty() {
        let active_idx = mention_highlight.min(mentions.len() - 1);
        let mut popup = col()
            .key(format!("{key}-mentions-popup"))
            .w(288.0)
            .padding(4.0)
            .gap(2.0)
            .radius(16.0)
            .fill(th.card)
            .border(1.0, th.border)
            .shadow(
                8.0,
                24.0,
                Color {
                    r: 0.0,
                    g: 0.0,
                    b: 0.0,
                    a: if th.dark { 0.45 } else { 0.14 },
                },
            );

        for (index, person) in mentions.iter().enumerate() {
            let handle = person.handle.clone();
            let selected = index == active_idx;
            let avatar = if let Some(pixels) =
                person.avatar.as_deref().and_then(|url| remote.get(url))
            {
                remote_avatar(
                    pixels,
                    24.0,
                    person.agent.is_none() || person.avatar_crop != Some(false),
                    None,
                )
                .key(format!("mention-av-{}", person.id))
            } else if let Some(agent) = &person.agent {
                if let Some(pixels) = agent_logo_pixels(agent, person.display_name.as_deref()) {
                    el().key(format!("mention-av-{}", person.id))
                        .size(24.0, 24.0)
                        .radius(12.0)
                        .clip_rounded(12.0)
                        .pixels(pixels)
                } else {
                    el().key(format!("mention-av-{}", person.id))
                        .size(24.0, 24.0)
                        .radius(12.0)
                        .center()
                        .fill(th.muted)
                        .child(icon(&SPARKLES, 12.0).color(th.agent_color(agent, None)))
                }
            } else {
                el().key(format!("mention-av-{}", person.id))
                    .size(24.0, 24.0)
                    .radius(12.0)
                    .center()
                    .fill(th.muted)
                    .child(
                        text(initials(&person.name))
                            .font(TextStyle::new(10.0, 500.0))
                            .color(th.muted_fg),
                    )
            };

            let secondary = if let Some(agent) = &person.agent {
                let owner = person.owner.as_deref().unwrap_or("");
                if person.display_name.is_some() {
                    format!("{} via {owner}", agent_label(agent))
                } else {
                    format!("via {owner}")
                }
            } else {
                format!("@{}", person.handle)
            };

            let item = row()
                .key(format!("mention-{}", person.id))
                .w_full()
                .px(8.0)
                .py(6.0)
                .gap(8.0)
                .center_y()
                .radius(11.0)
                // Tinted, so the gray avatar fallbacks stay visible on the selected row.
                .fill(if selected { th.primary_bright.alpha(0.12) } else { Color::TRANSPARENT })
                .hover(if selected { th.primary_bright.alpha(0.12) } else { th.hover })
                .cursor(Cursor::Pointer)
                .on_press(move |s: &mut AppState, tx: &mut Tx| {
                    tx.instant();
                    s.insert_mention(is_thread, &handle);
                })
                .child(avatar)
                .child(
                    text(person.display())
                        .font(kit.ty.ui_medium)
                        .color(th.foreground)
                        .truncate(),
                )
                .child(
                    text(secondary)
                        .font(kit.ty.small)
                        .color(th.muted_fg)
                        .truncate()
                        .grow(1.0),
                );
            popup = popup.child(item);
        }

        wrapper = wrapper.child(row().key(format!("{key}-mentions-align")).w_full().child(popup));
    }

    if let Some(err) = error {
        wrapper = wrapper.child(
            text(err.to_string())
                .font(kit.ty.small)
                .color(th.destructive)
                .px(4.0),
        );
    }

    wrapper.child(box_el)
}

// MARK: - Tasks Kanban Board Panel

const COLUMN_MIN_WIDTH: f32 = 212.0;

fn tasks_panel(s: &AppState, th: &BoardTheme, kit: &Kit) -> El {
    let mut filter_bar = row().key("tasks-filters").gap(6.0).center_y().no_window_drag();
    let all_active = s.task_channel_filter.is_none();
    filter_bar = filter_bar.child(
        el().key("filter-all")
            .h(28.0)
            .px(10.0)
            .center()
            .radius(999.0)
            .fill(if all_active { th.muted } else { Color::TRANSPARENT })
            .hover(th.hover)
            .border(1.0, th.border)
            .cursor(Cursor::Pointer)
            .child(
                text("All channels")
                    .font(kit.ty.small_medium)
                    .color(if all_active { th.foreground } else { th.muted_fg }),
            )
            .on_press(|s: &mut AppState| s.task_channel_filter = None),
    );
    // Only channels with something to show, so every one that matters stays reachable.
    for ch in s.channels.iter().filter(|ch| {
        s.task_channel_filter.as_deref() == Some(ch.path.as_str())
            || s.tasks.iter().any(|task| task.channel == ch.path)
    }) {
        let is_on = s.task_channel_filter.as_deref() == Some(ch.path.as_str());
        let path = ch.path.clone();
        filter_bar = filter_bar.child(
            el().key(format!("filter-{}", ch.path))
                .h(28.0)
                .px(10.0)
                .center()
                .radius(999.0)
                .fill(if is_on { th.muted } else { Color::TRANSPARENT })
                .hover(th.hover)
                .border(1.0, th.border)
                .cursor(Cursor::Pointer)
                .child(
                    text(s.conversation_label(&ch.path))
                        .font(kit.ty.small_medium)
                        .color(if is_on { th.foreground } else { th.muted_fg }),
                )
                .on_press(move |s: &mut AppState| s.task_channel_filter = Some(path.clone())),
        );
    }

    let new_task_btn = row()
        .key("new-task-btn")
        .h(30.0)
        .px(12.0)
        .gap(5.0)
        .center_y()
        .radius(8.0)
        .fill(th.primary)
        .cursor(Cursor::Pointer)
        .no_window_drag()
        .child(icon(&PLUS, 14.0).color(th.primary_fg))
        .child(text("New task").font(kit.ty.small_medium).color(th.primary_fg))
        .on_press(|s: &mut AppState| {
            s.new_task_channel = s
                .task_channel_filter
                .clone()
                .unwrap_or_else(|| s.active_channel.clone());
            s.modal = ActiveModal::NewTask;
            s.modal_input = TextEdit::new("");
            s.modal_input.focused = true;
        });

    let header = col()
        .key("tasks-header")
        .w_full()
        .child(
            row()
                .w_full()
                .h(52.0)
                .px(16.0)
                .gap(12.0)
                .center_y()
                .window_drag()
                .child(header_pill(th, kit, None, "Tasks"))
                .child(
                    el().key("tasks-filter-scroll")
                        .grow(1.0)
                        .min_w(0.0)
                        .scroll_x()
                        .child(filter_bar),
                )
                .child(new_task_btn),
        )
        .child(el().w_full().h(1.0).fill(th.border));

    let filtered: Vec<&Message> = s
        .tasks
        .iter()
        .filter(|m| {
            s.task_channel_filter
                .as_deref()
                .map(|ch| m.channel == ch)
                .unwrap_or(true)
        })
        .collect();

    let mut content = col().key("tasks-body").w_full().grow(1.0).min_h(0.0);

    if let Some(err) = &s.task_drag_error {
        content = content.child(
            row()
                .key("task-drag-error")
                .w_full()
                .px(16.0)
                .py(8.0)
                .center_y()
                .justify_between()
                .fill(th.destructive_bg)
                .child(text(err.clone()).font(kit.ty.small).color(th.destructive))
                .child(
                    el().key("dismiss-drag-err").label("Dismiss").help("Dismiss")
                        .size(22.0, 22.0)
                        .radius(6.0)
                        .center()
                        .cursor(Cursor::Pointer)
                        .child(icon(&X_ICON, 13.0).color(th.destructive))
                        .on_press(|s: &mut AppState| s.task_drag_error = None),
                ),
        );
    }

    let board_body = if filtered.is_empty() {
        col()
            .key("tasks-empty")
            .w_full()
            .grow(1.0)
            .center()
            .gap(8.0)
            .child(icon(&LIST_TODO, 28.0).color(th.muted_fg))
            .child(
                text(match &s.task_channel_filter {
                    Some(ch) => format!("No tasks in {}", s.conversation_label(ch)),
                    None => "No tasks yet".to_string(),
                })
                .font(kit.ty.ui_medium)
                .color(th.foreground),
            )
            .child(
                text("Create a task or turn any message into one.")
                    .font(kit.ty.small)
                    .color(th.muted_fg),
            )
    } else {
        // Horizontal scroll viewport so narrow windows / open thread panels can scroll all 4 columns.
        let mut board_row = row()
            // Columns share the width evenly, and scroll sideways once they reach their minimum.
            .key("kanban-scroll-x")
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .scroll_x()
            .padding(14.0)
            .gap(12.0);

        for spec in TASK_COLUMNS {
            let col_key = spec.key;
            let column_icon = match spec.icon {
                TaskState::Claimed => &CIRCLE_DOT,
                TaskState::Blocked => &HAND,
                TaskState::Completed => &CHECK,
                _ => &CIRCLE_DASHED,
            };
            let items: Vec<&Message> = filtered
                .iter()
                .copied()
                .filter(|m| {
                    m.task
                        .as_ref()
                        .map(|t| spec.states.contains(&t.state))
                        .unwrap_or(false)
                })
                .collect();

            let (drop_valid, drop_hovered, drop_invalid) = match &s.dragging_task {
                Some(drag_id) => {
                    let valid = s.can_drop_task_on_column(drag_id, col_key).is_ok();
                    let hovered = valid && s.drop_hover_col == Some(col_key);
                    (valid, hovered, !valid)
                }
                None => (false, false, false),
            };

            let mut cards = col()
                .key(format!("col-cards-{col_key}"))
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .gap(8.0)
                .scroll(ScrollSpec { stick_bottom: false });

            if items.is_empty() {
                cards = cards.child(
                    el().key(format!("col-empty-{col_key}"))
                        .w_full()
                        .py(20.0)
                        .center()
                        .child(text("Nothing here").font(kit.ty.small).color(th.muted_fg)),
                );
            } else {
                for task in &items {
                    let active = s.selected_thread.as_deref() == Some(task.id.as_str());
                    let is_dragging = s.dragging_task.as_deref() == Some(task.id.as_str());
                    cards = cards.child(task_card(task, active, is_dragging, s, th, kit));
                }
            }

            let col_bg = if drop_hovered {
                th.primary.alpha(0.14)
            } else {
                th.muted_soft
            };
            let col_border = if drop_hovered {
                th.primary_bright
            } else if drop_valid {
                th.primary_bright.alpha(0.4)
            } else {
                Color::TRANSPARENT
            };

            let mut column = col()
                .key(format!("col-{col_key}"))
                .w(COLUMN_MIN_WIDTH)
                .min_w(COLUMN_MIN_WIDTH)
                .grow(1.0)
                .h_full()
                .min_h(0.0)
                .padding(10.0)
                .gap(10.0)
                .radius(14.0)
                .fill(col_bg)
                .border(2.0, col_border)
                .accepts_payload(|_: &AppState, payload| payload.is::<String>())
                .on_payload_hover(move |s: &mut AppState, hover, _| {
                    if matches!(hover.phase(), PayloadHoverPhase::Leave) {
                        if s.drop_hover_col == Some(col_key) {
                            s.drop_hover_col = None;
                        }
                    } else {
                        s.drop_hover_col = Some(col_key);
                    }
                })
                .on_payload_drop_as::<AppState, String>(move |s, task_id, _, _| {
                    s.drop_task_on_column(task_id, col_key);
                })
                .child(
                    row()
                        .w_full()
                        .px(4.0)
                        .gap(7.0)
                        .center_y()
                        .child(icon(column_icon, 15.0).color(task_colors(spec.icon, th).1))
                        .child(
                            text(spec.title)
                                .font(TextStyle::new(14.5, 600.0))
                                .color(th.foreground),
                        )
                        .child(
                            text(items.len().to_string())
                                .font(TextStyle::new(13.0, 400.0))
                                .color(th.muted_fg),
                        ),
                )
                .child(cards);

            if drop_invalid {
                column = column.opacity(0.45);
            }
            board_row = board_row.child(column);
        }

        board_row
    };

    panel_shell("panel-tasks", th)
        .grow(1.0)
        .child(header)
        .child(content.child(board_body))
}

fn task_card(
    msg: &Message,
    active: bool,
    is_dragging: bool,
    s: &AppState,
    th: &BoardTheme,
    kit: &Kit,
) -> El {
    let remote = &s.remote_avatars;
    let id = msg.id.clone();
    let drag_id = msg.id.clone();
    let mut card = col()
        .key(format!("task-card-{}", msg.id))
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(12.0)
        .fill(th.card)
        .border(1.0, if active { th.primary_bright } else { th.border })
        .cursor(Cursor::Pointer)
        .drag_payload(drag_id)
        .on_payload_drag_start(|s: &mut AppState, payload, _| {
            if let Some(tid) = payload.downcast_ref::<String>() {
                s.dragging_task = Some(tid.clone());
                s.task_drag_error = None;
            }
        })
        .on_payload_drag_end(|s: &mut AppState, _, _| {
            s.dragging_task = None;
            s.drop_hover_col = None;
        })
        .on_press(move |s: &mut AppState, tx: &mut Tx| {
            tx.instant();
            s.open_thread(id.clone());
        })
        .child(
            text(plain_text(&msg.text, msg.mentions.as_ref()))
                .font(kit.ty.ui)
                .color(th.foreground)
                .wrap(),
        );

    if is_dragging {
        card = card.opacity(0.3);
    }

    if let Some(task) = &msg.task {
        if let Some(blocked) = &task.blocked {
            card = card.child(
                row()
                    .w_full()
                    .px(8.0)
                    .py(5.0)
                    .gap(5.0)
                    .center_y()
                    .radius(8.0)
                    .fill(th.warning_bg)
                    .child(icon(&HAND, 13.0).color(th.warning))
                    .child(
                        text(blocked.reason.clone())
                            .font(TextStyle::new(11.5, 400.0))
                            .color(th.warning)
                            .wrap()
                            .grow(1.0),
                    ),
            );
        } else if let Some(result) = &task.result {
            if !result.is_empty() {
                card = card.child(
                    row()
                        .w_full()
                        .px(8.0)
                        .py(5.0)
                        .gap(5.0)
                        .center_y()
                        .radius(8.0)
                        .fill(th.success_bg)
                        .child(icon(&CHECK, 13.0).color(th.success))
                        .child(
                            text(result.clone())
                                .font(TextStyle::new(11.5, 400.0))
                                .color(th.success)
                                .wrap()
                                .grow(1.0),
                        ),
                );
            }
        }
    }

    let mut left = row().grow(1.0).min_w(0.0).gap(8.0).center_y().child(
        text(s.conversation_label(&msg.channel))
            .font(TextStyle::new(11.5, 500.0))
            .color(th.muted_fg)
            .truncate(),
    );
    if let Some(replies) = msg.reply_count {
        if replies > 0 {
            left = left.child(
                row()
                    .gap(3.0)
                    .center_y()
                    .child(icon(&MESSAGE_SQUARE, 12.0).color(th.muted_fg))
                    .child(
                        text(replies.to_string())
                            .font(TextStyle::new(11.5, 400.0))
                            .color(th.muted_fg),
                    ),
            );
        }
    }

    // Who it's with: whoever holds it now, else who it's for, else who made it.
    let actor = msg.task.as_ref().and_then(|task| {
        task.claim.as_ref().and_then(|claim| claim.actor.as_ref()).or(task.target.as_ref())
    });
    let (avatar, person_label) = match actor {
        Some(actor) => (actor_avatar(actor, 20.0, s, th), actor_label(actor)),
        None => (
            sender_avatar(msg, 20.0, remote, th),
            msg.sender_name(),
        ),
    };
    let person_label = person_label.split(" via ").next().unwrap_or_default();
    let person_label = if actor.map_or(msg.agent.is_some(), |actor| actor.agent == Some(true)) {
        person_label
    } else {
        person_label.split_whitespace().next().unwrap_or_default()
    }
    .to_string();

    let right = row()
        .gap(5.0)
        .center_y()
        .child(avatar)
        .child(
            text(person_label)
                .font(TextStyle::new(11.5, 400.0))
                .color(th.muted_fg)
                .truncate(),
        );

    card.child(
        row()
            .w_full()
            .center_y()
            .gap(6.0)
            .child(left)
            .child(right),
    )
}

// MARK: - Right Thread / Task Inspector Panel

fn thread_panel(s: &AppState, thread_id: &str, th: &BoardTheme, kit: &Kit) -> El {
    let detail = s.threads.get(thread_id);
    let is_task = detail.is_some_and(|d| d.message.task.is_some());
    let channel_name = s.conversation_label(
        detail.map_or(s.active_channel.as_str(), |d| &d.message.channel),
    );

    let header_left = row()
        .gap(8.0)
        .center_y()
        .child(header_pill(
            th,
            kit,
            None,
            if is_task { "Task" } else { "Thread" },
        ))
        .child(
            text(channel_name)
                .font(kit.ty.small)
                .color(th.muted_fg),
        );

    let mut header_right = row().gap(4.0).center_y().no_window_drag();
    if let Some(d) = detail {
        if d.message.task.is_none() {
            let mid = d.message.id.clone();
            let ch = d.message.channel.clone();
            header_right = header_right.child(
                row()
                    .key("thread-make-task")
                    .h(28.0)
                    .px(9.0)
                    .gap(5.0)
                    .center_y()
                    .radius(8.0)
                    .hover(th.hover)
                    .cursor(Cursor::Pointer)
                    .child(icon(&LIST_TODO, 14.0).color(th.muted_fg))
                    .child(
                        text("Make task")
                            .font(kit.ty.small_medium)
                            .color(th.foreground),
                    )
                    .on_press(move |s: &mut AppState| s.make_task(mid.clone(), ch.clone())),
            );
        }
    }
    header_right = header_right.child(
        el().key("close-thread").label("Close thread").help("Close thread")
            .size(28.0, 28.0)
            .radius(8.0)
            .center()
            .hover(th.hover)
            .cursor(Cursor::Pointer)
            .child(icon(&X_ICON, 15.0).color(th.muted_fg))
            .on_press(|s: &mut AppState, tx: &mut Tx| {
                tx.instant();
                s.selected_thread = None;
            }),
    );

    let header = col()
        .key("thread-header")
        .w_full()
        .child(
            row()
                .w_full()
                .h(52.0)
                .px(14.0)
                .center_y()
                .justify_between()
                .window_drag()
                .child(header_left)
                .child(header_right),
        )
        .child(el().w_full().h(1.0).fill(th.border));

    let mut body_content = col()
        .key(format!("thread-content-{thread_id}"))
        .w_full()
        .px(12.0)
        .pt(12.0)
        .pb(84.0)
        .gap(6.0);

    if let Some(d) = detail {
        body_content = body_content.child(message_row(&d.message, false, false, false, s, th, kit));

        if let Some(task) = &d.message.task {
            body_content = body_content.child(task_detail_card(&d.message, task.state, th, kit));
        }

        let count_label = match d.replies.len() {
            0 => "No replies yet".to_string(),
            1 => "1 reply".to_string(),
            n => format!("{n} replies"),
        };
        body_content = body_content.child(
            row()
                .key("thread-replies-div")
                .w_full()
                .px(10.0)
                .py(8.0)
                .gap(8.0)
                .center_y()
                .child(text(count_label).font(kit.ty.small_medium).color(th.muted_fg))
                .child(el().grow(1.0).h(1.0).fill(th.border)),
        );

        let mut prev: Option<&Message> = None;
        for reply in &d.replies {
            let compact = prev.is_some_and(|previous| continues(previous, reply));
            body_content = body_content.child(message_row(reply, compact, false, false, s, th, kit));
            prev = Some(reply);
        }
    } else {
        body_content = body_content.child(
            col()
                .w_full()
                .py(32.0)
                .center()
                .child(text("Loading thread…").font(kit.ty.small).color(th.muted_fg)),
        );
    }

    let scroll_area = col()
        .key(format!("thread-scroll-{thread_id}"))
        .w_full()
        .h_full()
        .scroll(ScrollSpec::stick_bottom())
        .child(body_content);

    let mentions = s.mention_suggestions(&s.thread_composer.text, true);
    let floating_composer = col()
        .key("thread-composer-overlay")
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .justify_end()
        .child(composer_view(
            "thread-composer",
            "Reply in thread",
            &s.thread_composer,
            s.sending,
            s.thread_error.as_ref().filter(|(id, _)| id == thread_id).map(|(_, error)| error.as_str()),
            &mentions,
            s.mention_highlight,
            true,
            &s.remote_avatars,
            |s| &mut s.thread_composer,
            |s| s.send_thread_reply(),
            th,
            kit,
        ));

    let body_stack = el()
        .key("thread-body-stack")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .child(scroll_area)
        .child(floating_composer);

    panel_shell("panel-thread", th)
        .w(390.0)
        .child(header)
        .child(body_stack)
}

fn task_detail_card(msg: &Message, state: TaskState, th: &BoardTheme, kit: &Kit) -> El {
    let mut card = col()
        .key(format!("task-detail-{}", msg.id))
        .w_full()
        .px(12.0)
        .py(10.0)
        .gap(8.0)
        .radius(12.0)
        .fill(th.muted_soft)
        .border(1.0, th.border);

    if let Some(task) = &msg.task {
        if let Some(claim) = &task.claim {
            if let Some(actor) = &claim.actor {
                card = card.child(
                    text(format!("{} is working on this", actor_label(actor)))
                        .font(kit.ty.small_medium)
                        .color(th.primary_bright),
                );
            }
        }
        if let Some(blocked) = &task.blocked {
            card = card.child(
                text(format!("Blocked: {}", blocked.reason))
                    .font(kit.ty.small)
                    .color(th.warning)
                    .wrap(),
            );
        }
        if let Some(result) = &task.result {
            if !result.is_empty() {
                card = card.child(
                    text(format!("Result: {result}"))
                        .font(kit.ty.small)
                        .color(th.success)
                        .wrap(),
                );
            }
        }
    }

    let mut actions = row().gap(6.0).center_y();
    let mid = msg.id.clone();
    let ch = msg.channel.clone();

    let action_btn = |key: &'static str,
                      label: &'static str,
                      primary: bool,
                      action: Option<TaskAction>,
                      mid: String,
                      ch: String| {
        el().key(key)
            .h(28.0)
            .px(10.0)
            .center()
            .radius(8.0)
            .fill(if primary { th.primary } else { th.card })
            .border(1.0, if primary { th.primary } else { th.border })
            .cursor(Cursor::Pointer)
            .child(
                text(label)
                    .font(kit.ty.small_medium)
                    .color(if primary { th.primary_fg } else { th.foreground }),
            )
            .on_press(move |s: &mut AppState| match action {
                Some(act) => s.run_task_action(act, mid.clone(), ch.clone(), None),
                None => {
                    s.modal = ActiveModal::BlockTask {
                        id: mid.clone(),
                        channel: ch.clone(),
                    };
                    s.modal_input = TextEdit::new("");
                    s.modal_input.focused = true;
                }
            })
    };

    match state {
        TaskState::Ready => {
            actions = actions
                .child(action_btn("act-done", "Mark done", true, Some(TaskAction::Complete), mid.clone(), ch.clone()))
                .child(action_btn("act-block", "Block…", false, None, mid.clone(), ch.clone()))
                .child(action_btn("act-cancel", "Cancel", false, Some(TaskAction::Cancel), mid, ch));
            card = card.child(actions);
        }
        TaskState::Waiting => {
            actions = actions
                .child(action_btn("act-block", "Block…", false, None, mid.clone(), ch.clone()))
                .child(action_btn("act-cancel", "Cancel", false, Some(TaskAction::Cancel), mid, ch));
            card = card.child(actions);
        }
        TaskState::Blocked => {
            actions = actions
                .child(action_btn("act-unblock", "Unblock", true, Some(TaskAction::Unblock), mid.clone(), ch.clone()))
                .child(action_btn("act-done", "Mark done", false, Some(TaskAction::Complete), mid.clone(), ch.clone()))
                .child(action_btn("act-cancel", "Cancel", false, Some(TaskAction::Cancel), mid, ch));
            card = card.child(actions);
        }
        TaskState::Failed => {
            actions = actions
                .child(action_btn("act-reopen", "Reopen", true, Some(TaskAction::Reopen), mid.clone(), ch.clone()))
                .child(action_btn("act-cancel", "Cancel", false, Some(TaskAction::Cancel), mid, ch));
            card = card.child(actions);
        }
        TaskState::Claimed | TaskState::Completed | TaskState::Canceled => {}
    }

    el().px(10.0).py(4.0).child(card)
}

// MARK: - Settings Panel (centered & matching website Profile / Assistants tabs)

fn update_controls(s: &AppState, th: &BoardTheme, kit: &Kit) -> El {
    let can_restart = s.can_restart_for_update();
    let (label, action): (String, Option<(&str, fn(&mut AppState))>) = match &s.update_status {
        UpdateStatus::Unavailable => ("Updates are available in the installed desktop app.".into(), None),
        UpdateStatus::Idle => ("Automatically checked when Family Board opens.".into(), Some(("Check for updates", AppState::check_updates))),
        UpdateStatus::Checking => ("Checking for and downloading updates…".into(), None),
        UpdateStatus::Current => ("You’re up to date.".into(), Some(("Check again", AppState::check_updates))),
        UpdateStatus::Ready(asset) if can_restart => (format!("Version {} is ready.", asset.Version), Some(("Restart to update", AppState::install_update))),
        UpdateStatus::Ready(_) => ("Send or clear your drafts before restarting.".into(), None),
        UpdateStatus::Installing | UpdateStatus::Restarting => ("Restarting to install the update…".into(), None),
        UpdateStatus::Failed => ("Couldn’t update. You can keep using this version.".into(), Some(("Try again", AppState::check_updates))),
    };
    let mut panel = col().key("desktop-update-controls").gap(8.0)
        .child(text(label).font(kit.ty.small).color(th.muted_fg));
    if let Some((caption, on_press)) = action {
        panel = panel.child(row().child(
            el().key("desktop-update-action").px(12.0).h(32.0).center()
                .radius(8.0).fill(th.primary).cursor(Cursor::Pointer)
                .child(text(caption.to_string()).font(kit.ty.small_medium).color(th.primary_fg))
                .on_press(on_press),
        ));
    }
    panel
}

fn settings_panel(s: &AppState, th: &BoardTheme, kit: &Kit) -> El {
    let header = col()
        .key("settings-header")
        .w_full()
        .child(
            row()
                .w_full()
                .h(52.0)
                .px(16.0)
                .center_y()
                .window_drag()
                .child(header_pill(th, kit, None, "Settings")),
        )
        .child(el().w_full().h(1.0).fill(th.border));

    let tab_btn = |key: &'static str, label: &'static str, tab: SettingsTab| {
        let active = s.settings_tab == tab;
        el().key(key)
            .h(30.0)
            .px(14.0)
            .center()
            .radius(8.0)
            .fill(if active { th.card } else { Color::TRANSPARENT })
            .border(1.0, if active { th.border } else { Color::TRANSPARENT })
            .cursor(Cursor::Pointer)
            .child(
                text(label)
                    .font(kit.ty.small_medium)
                    .color(if active { th.foreground } else { th.muted_fg }),
            )
            .on_press(move |s: &mut AppState, tx: &mut Tx| {
                tx.instant();
                s.settings_tab = tab;
            })
    };

    let tabs = row()
        .key("settings-tabs")
        .padding(3.0)
        .gap(2.0)
        .radius(10.0)
        .fill(th.muted_soft)
        .child(tab_btn("tab-profile", "Profile", SettingsTab::Profile))
        .child(tab_btn("tab-conversations", "Conversations", SettingsTab::Conversations))
        .child(tab_btn("tab-assistants", "Assistants", SettingsTab::Assistants))
        .child(tab_btn("tab-updates", "Updates", SettingsTab::Updates));

    let card = |key: &'static str, title: &str, subtitle: &str, inner: El| {
        col()
            .key(key)
            .w_full()
            .padding(20.0)
            .gap(14.0)
            .radius(14.0)
            .fill(th.card)
            .border(1.0, th.border)
            .child(
                col()
                    .gap(2.0)
                    .child(text(title.to_string()).font(kit.ty.body_medium).color(th.foreground))
                    .child(text(subtitle.to_string()).font(kit.ty.small).color(th.muted_fg).wrap()),
            )
            .child(inner)
    };

    let name = s
        .user
        .as_ref()
        .map(|u| u.name.clone())
        .unwrap_or_else(|| "Member".into());
    let email = s
        .user
        .as_ref()
        .map(|u| u.email.clone())
        .unwrap_or_default();

    let mut inner_col = col()
        .key("settings-center")
        .w_full()
        .max_w(620.0)
        .gap(16.0)
        .child(row().child(tabs));

    match s.settings_tab {
        SettingsTab::Conversations => {
            let option = |inline: bool, key: &str, label: &str| {
                let active = inline == s.inline_replies;
                el().key(key.to_string()).px(12.0).h(32.0).radius(8.0).center()
                    .fill(if active { th.muted_soft } else { Color::TRANSPARENT })
                    .border(1.0, th.border).cursor(Cursor::Pointer)
                    .child(text(label.to_string()).font(kit.ty.ui_medium).color(th.foreground))
                    .on_press(move |s: &mut AppState, tx: &mut Tx| {
                        if s.inline_replies != inline { s.set_inline_replies(inline); }
                        tx.instant();
                    })
            };
            inner_col = inner_col.child(card("settings-conversations-card", "Reply layout",
                "Choose where replies appear.", row().gap(8.0)
                    .child(option(true, "replies-inline", "In the channel"))
                    .child(option(false, "replies-panel", "Separate panel"))));
        }
        SettingsTab::Profile => {
            let profile_card = card(
                "settings-profile-card",
                "Profile",
                "How you appear to your family and agents on the board.",
                row()
                    .w_full()
                    .center_y()
                    .justify_between()
                    .child(
                        row()
                            .gap(12.0)
                            .center_y()
                            .child(
                                if let Some(pixels) = s
                                    .user
                                    .as_ref()
                                    .and_then(|u| u.image.as_deref())
                                    .and_then(|url| s.remote_avatars.get(url))
                                {
                                    el().size(44.0, 44.0)
                                        .radius(22.0)
                                        .clip_rounded(22.0)
                                        .border(0.5, th.border)
                                        .pixels_fit(pixels, SurfaceFit::Fill)
                                } else {
                                    el().size(44.0, 44.0)
                                        .radius(22.0)
                                        .center()
                                        .fill(th.primary)
                                        .child(
                                            text(initials(&name))
                                                .font(kit.ty.ui_medium)
                                                .color(th.primary_fg),
                                        )
                                },
                            )
                            .child(
                                col()
                                    .gap(2.0)
                                    .child(text(name).font(kit.ty.ui_medium).color(th.foreground))
                                    .child(text(email).font(kit.ty.small).color(th.muted_fg)),
                            ),
                    )
                    .child(
                        el().key("settings-signout")
                            .h(32.0)
                            .px(12.0)
                            .center()
                            .radius(8.0)
                            .fill(th.destructive_bg)
                            .cursor(Cursor::Pointer)
                            .child(text("Sign out").font(kit.ty.small_medium).color(th.destructive))
                            .on_press(|s: &mut AppState| s.sign_out()),
                    ),
            );

            let connection_card = card(
                "settings-connection-card",
                "Connection",
                "Server and live event stream status.",
                col()
                    .gap(10.0)
                    .child(
                        row()
                            .w_full()
                            .justify_between()
                            .child(text("Server").font(kit.ty.small).color(th.muted_fg))
                            .child(
                                text(if s.mock {
                                    "Sample Data".to_string()
                                } else {
                                    s.client.base_url.clone()
                                })
                                .font(kit.ty.small_medium)
                                .color(th.foreground),
                            ),
                    )
                    .child(
                        row()
                            .w_full()
                            .justify_between()
                            .child(text("Live updates").font(kit.ty.small).color(th.muted_fg))
                            .child(
                                text(s.live_status.label())
                                    .font(kit.ty.small_medium)
                                    .color(th.foreground),
                            ),
                    ),
            );

            inner_col = inner_col.child(profile_card).child(connection_card);
        }
        SettingsTab::Updates => {
            inner_col = inner_col.child(card(
                "settings-updates-card",
                "App updates",
                concat!("Family Board ", env!("CARGO_PKG_VERSION")),
                update_controls(s, th, kit),
            ));
        }
        SettingsTab::Assistants => {
            let agents: Vec<&Person> = s.people.iter().filter(|p| p.agent.is_some()).collect();
            let members: Vec<&Person> = s.people.iter().filter(|p| p.agent.is_none()).collect();

            let mut agents_list = col().gap(10.0);
            if agents.is_empty() {
                agents_list = agents_list.child(
                    text("No assistants connected yet.")
                        .font(kit.ty.small)
                        .color(th.muted_fg),
                );
            } else {
                for person in agents {
                    let avatar = if let Some(pixels) = person
                        .avatar
                        .as_deref()
                        .and_then(|url| s.remote_avatars.get(url))
                    {
                        remote_avatar(pixels, 32.0, person.avatar_crop != Some(false), None)
                    } else if let Some(agent) = &person.agent {
                        if let Some(pixels) =
                            agent_logo_pixels(agent, person.display_name.as_deref())
                        {
                            el().size(32.0, 32.0)
                                .radius(16.0)
                                .clip_rounded(16.0)
                                .pixels(pixels)
                        } else {
                            el().size(32.0, 32.0)
                                .radius(16.0)
                                .center()
                                .fill(th.muted)
                                .child(icon(&SPARKLES, 15.0).color(th.agent_color(agent, None)))
                        }
                    } else {
                        el().size(32.0, 32.0).radius(16.0).fill(th.muted)
                    };
                    agents_list = agents_list.child(
                        row()
                            .key(format!("agent-row-{}", person.id))
                            .w_full()
                            .gap(12.0)
                            .center_y()
                            .child(avatar)
                            .child(
                                col()
                                    .gap(1.0)
                                    .child(
                                        row()
                                            .gap(6.0)
                                            .center_y()
                                            .child(
                                                text(person.display())
                                                    .font(kit.ty.ui_medium)
                                                    .color(th.foreground),
                                            )
                                            .child(
                                                text(
                                                    person
                                                        .owner
                                                        .as_deref()
                                                        .map(|o| format!("via {o}"))
                                                        .unwrap_or_default(),
                                                )
                                                .font(kit.ty.small)
                                                .color(th.muted_fg),
                                            ),
                                    )
                                    .child(
                                        text(format!("@{}", person.handle))
                                            .font(TextStyle::new(11.5, 400.0))
                                            .color(th.muted_fg),
                                    ),
                            ),
                    );
                }
            }

            let mut family_list = col().gap(10.0);
            for person in members {
                let member_avatar = if let Some(pixels) = person
                    .avatar
                    .as_deref()
                    .and_then(|url| s.remote_avatars.get(url))
                {
                    el().size(32.0, 32.0)
                        .radius(16.0)
                        .clip_rounded(16.0)
                        .pixels_fit(pixels, SurfaceFit::Fill)
                } else {
                    el().size(32.0, 32.0)
                        .radius(16.0)
                        .center()
                        .fill(th.muted)
                        .child(
                            text(initials(&person.name))
                                .font(kit.ty.small_medium)
                                .color(th.muted_fg),
                        )
                };
                family_list = family_list.child(
                    row()
                        .key(format!("member-row-{}", person.id))
                        .w_full()
                        .gap(12.0)
                        .center_y()
                        .child(member_avatar)
                        .child(
                            col()
                                .gap(1.0)
                                .child(
                                    text(person.name.clone())
                                        .font(kit.ty.ui_medium)
                                        .color(th.foreground),
                                )
                                .child(
                                    text(format!("@{}", person.handle))
                                        .font(TextStyle::new(11.5, 400.0))
                                        .color(th.muted_fg),
                                ),
                        ),
                );
            }

            inner_col = inner_col
                .child(card(
                    "settings-agents-card",
                    "Connected assistants",
                    "AI assistants that can read, post, and pick up tasks on your family board.",
                    agents_list,
                ))
                .child(card(
                    "settings-family-card",
                    "Family members",
                    "Everyone who shares this board.",
                    family_list,
                ));
        }
    }

    let body = col()
        .key("settings-scroll")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .items_center()
        .px(24.0)
        .py(24.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(inner_col);

    panel_shell("panel-settings", th).grow(1.0).child(header).child(body)
}

// MARK: - Modal Overlay

fn modal_overlay(s: &AppState, th: &BoardTheme, kit: &Kit) -> El {
    let new_task_desc = format!(
        "Posts in {}, where anyone in the family or an agent can pick it up.",
        s.conversation_label(&s.new_task_channel),
    );
    let can_submit = !s.edit_pending && !s.modal_input.text.trim().is_empty();
    let (title, desc, placeholder, action_label) = match &s.modal {
        ActiveModal::NewDirectMessage => (
            "New direct message",
            "Assistants connected to either account can read and reply.",
            "Find a family member",
            "",
        ),
        ActiveModal::NewChannel => (
            "New channel",
            "It appears for everyone once you post the first message.",
            "weekend-plans",
            "Open",
        ),
        ActiveModal::NewTask => (
            "New task",
            new_task_desc.as_str(),
            "What needs to get done?",
            "Create task",
        ),
        ActiveModal::BlockTask { .. } => (
            "Block this task",
            "Say what it's waiting on, so whoever picks it up next knows.",
            "Waiting on dates from Mom",
            "Block task",
        ),
        ActiveModal::React { .. } => (
            "Add reaction",
            "Pick one below, or paste one emoji from your system’s emoji picker.",
            "Paste an emoji",
            "Add reaction",
        ),
        ActiveModal::EditMessage { .. } => (
            "Edit message",
            "Change the text. Any attachments stay as they are.",
            "Message text",
            if s.edit_pending { "Saving…" } else { "Save changes" },
        ),
        ActiveModal::None => return el(),
    };
    let editing = matches!(s.modal, ActiveModal::EditMessage { .. });

    let mut dialog = col()
        .key("modal-dialog")
        .w(400.0)
        .padding(22.0)
        .gap(14.0)
        .radius(16.0)
        .fill(th.card)
        .border(1.0, th.border)
        .child(
            col()
                .gap(4.0)
                .child(text(title).font(kit.ty.body_medium).color(th.foreground))
                .child(text(desc).font(kit.ty.small).color(th.muted_fg).wrap()),
        );
    if let ActiveModal::React { id } = &s.modal {
        let mut quick = row().w_full().flex_wrap().gap(5.0);
        for &(glyph, name) in TOOLBAR_REACTIONS.iter().chain(OTHER_REACTIONS) {
            let id = id.clone();
            quick = quick.child(
                el().key(format!("reaction-option-{glyph}"))
                    .size(34.0, 34.0)
                    .radius(8.0)
                    .center()
                    .fill(th.background)
                    .border(1.0, th.border)
                    .hover(th.hover)
                    .cursor(Cursor::Pointer)
                    .label(name)
                    .help(name)
                    .child(text(glyph).font(kit.ty.body_medium).color(th.foreground))
                    .on_press(move |s: &mut AppState| s.add_reaction(id.clone(), glyph.into())),
            );
        }
        dialog = dialog.child(quick);
        if let Some(error) = &s.reaction_picker_error {
            dialog = dialog.child(text(error).font(kit.ty.small).color(th.destructive).wrap());
        }
    }
    if editing && let Some(error) = &s.edit_error {
        dialog = dialog.child(text(error).font(kit.ty.small).color(th.destructive).wrap());
    }
    let editor = text_input(&s.modal_input, kit.ty.ui)
        .key("modal-input")
        .label(title)
        .placeholder(placeholder, th.muted_fg)
        .color(th.foreground)
        .grow(1.0)
        .on_edit(|s: &mut AppState| &mut s.modal_input);
    let input = if editing {
        if s.edit_pending {
            el().min_h(85.0).child(text("Saving your edit…").font(kit.ty.ui).color(th.muted_fg))
        } else {
            auto_grow(editor, 4, 9).w_full().min_w(0.0)
        }
    } else {
        el()
            .h(38.0)
            .center_y()
            .child(editor.on_submit(|s: &mut AppState, _| s.submit_modal()))
    };
    dialog = dialog.child(
        col()
            .w_full()
            .padding(if editing { 10.0 } else { 0.0 })
            .px(12.0)
            .radius(10.0)
            .fill(th.background)
            .border(1.0, th.input_border)
            .child(input),
    );
    if s.modal == ActiveModal::NewDirectMessage {
        let recipients = s.dm_recipients();
        if let Some(error) = &s.dm_error {
            dialog = dialog.child(text(error).font(kit.ty.small).color(th.destructive).wrap());
        }
        if s.dm_pending {
            dialog = dialog.child(text("Opening…").font(kit.ty.ui).color(th.muted_fg));
        } else if recipients.is_empty() {
            let hint = if s.people.is_empty() { "Loading family members…" } else { "No matching family members." };
            dialog = dialog.child(text(hint).font(kit.ty.ui).color(th.muted_fg));
        } else {
            let mut people = col().key("dm-people").w_full().h(40.0 * recipients.len().min(6) as f32)
                .scroll(ScrollSpec { stick_bottom: false });
            for person in recipients {
                let id = person.id.clone();
                people = people.child(
                    row().key(format!("dm-person-{id}")).w_full().h(40.0).min_h(40.0)
                        .center_y().gap(10.0).px(8.0).radius(8.0).hover(th.hover).cursor(Cursor::Pointer)
                        .child(member_avatar(s, &person.name, person.avatar.as_deref(), 24.0, th))
                        .child(text(person.name.clone()).font(kit.ty.ui_medium).color(th.foreground).truncate())
                        .on_press(move |s: &mut AppState| s.open_dm(&id)),
                );
            }
            dialog = dialog.child(people);
        }
    }

    let mut actions = row().w_full().justify_end().gap(8.0);
    if !s.dm_pending {
        actions = actions.child(
            el().key("modal-cancel")
                .h(32.0)
                .px(12.0)
                .center()
                .radius(8.0)
                .fill(th.background)
                .border(1.0, th.border)
                .cursor(Cursor::Pointer)
                .child(text("Cancel").font(kit.ty.small_medium).color(th.foreground))
                .on_press(|s: &mut AppState| s.close_modal()),
        );
    }
    if s.modal != ActiveModal::NewDirectMessage {
        actions = actions.child(
            el().key("modal-submit")
                .h(32.0)
                .px(14.0)
                .center()
                .radius(8.0)
                .fill(if can_submit { th.primary } else { th.muted })
                .cursor(if can_submit { Cursor::Pointer } else { Cursor::Default })
                .child(
                    text(action_label)
                        .font(kit.ty.small_medium)
                        .color(if can_submit { th.primary_fg } else { th.muted_fg }),
                )
                .on_press(|s: &mut AppState| s.submit_modal()),
        );
    }
    let dialog = dialog.child(actions);

    let scrim = el().key("modal-scrim")
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .center()
        .fill(th.scrim)
        .child(dialog);
    if editing || s.modal == ActiveModal::NewDirectMessage { scrim.hit() } else { scrim }
}

#[cfg(test)]
mod reaction_ui_tests {
    use crate::state::BgEvent;
    use crate::models::ThreadDetail;

    use super::*;
    use rune::{Env, PaintCommand, Runtime};

    fn test_view(s: &AppState, _: &mut Cx<AppState>) -> El {
        let theme = BoardTheme::new(false);
        let kit = Kit::neutral(false);
        let thread = &s.threads["7"];
        let mut root = col()
            .w_full()
            .h_full()
            .padding(24.0)
            .gap(14.0)
            .child(message_row(&thread.message, false, false, true, s, &theme, &kit))
            .child(message_row(&thread.replies[0], false, false, false, s, &theme, &kit));
        if s.modal != ActiveModal::None {
            root = root.child(modal_overlay(s, &theme, &kit));
        }
        root
    }

    #[test]
    fn direct_messages_use_only_other_people_and_keep_their_own_drafts() {
        let mut state = AppState::new(true);
        state.channel_composer = TextEdit::new("Public draft");
        let mut runtime = Runtime::new(state, view, (1180.0, 820.0), Env::new(false, 1.0));
        runtime.frame(0.0);
        runtime.click("new-dm-btn");
        runtime.frame(0.016);
        assert!(runtime.find("dm-person-family:member:u1").is_none());
        assert!(runtime.find("dm-person-family:member:u1+claude").is_none());
        runtime.click("dm-person-family:member:u2");
        runtime.frame(0.016);
        let path = runtime.state.active_channel.clone();
        assert!(runtime.state.is_dm(&path));
        assert!(runtime.find(&format!("dm-{path}")).is_some());
        assert!(runtime.find(&format!("ch-{path}")).is_none());
        assert!(runtime.state.channel_composer.text.is_empty());
        let mut outsider = runtime.state.people[0].clone();
        outsider.id = "family:member:outside".into();
        runtime.state.people.push(outsider);
        let mentions = runtime.state.mention_suggestions("@", false);
        assert!(!mentions.iter().any(|p| p.id == "family:member:outside"));
        assert!(mentions.iter().any(|p| p.id == "family:member:u1+claude"));
        assert!(runtime.elements().iter().any(|e| e.label.as_deref() == Some("Message Mom")));
        runtime.state.channel_composer = TextEdit::new("Private draft");
        runtime.click("ch-general");
        runtime.frame(0.016);
        assert_eq!(runtime.state.channel_composer.text, "Public draft");
        runtime.click("new-dm-btn");
        runtime.frame(0.016);
        runtime.click("dm-person-family:member:u2");
        runtime.frame(0.016);
        assert_eq!(runtime.state.active_channel, path);
        assert_eq!(runtime.state.channel_composer.text, "Private draft");
        assert_eq!(runtime.state.channels.iter().filter(|c| c.direct_member_id.is_some()).count(), 1);
    }

    #[test]
    fn private_channel_uses_its_name_in_rendered_board_tasks_and_thread() {
        const ROUTE: &str = "private/0123456789abcdef";
        let mut state = AppState::new(true);
        state.channels.insert(0, crate::models::Channel {
            path: ROUTE.into(),
            name: Some("test-project".into()),
            is_private: Some(true),
            ..Default::default()
        });
        state.active_channel = ROUTE.into();
        state.selected_thread = Some("7".into());
        state.threads.get_mut("7").unwrap().message.channel = ROUTE.into();

        let mut runtime = Runtime::new(state, view, (1180.0, 740.0), Env::new(false, 1.0));
        runtime.frame(0.0);
        let elements = runtime.elements();
        let text: Vec<&str> = elements.iter().flat_map(|e| [e.text.as_deref(), e.label.as_deref()]).flatten().collect();
        assert!(text.contains(&"test-project"), "header/sidebar");
        assert!(text.iter().filter(|s| **s == "test-project").count() >= 4, "header, sidebar, intro and thread");
        assert!(text.contains(&"This is the very beginning of the test-project channel."));
        assert!(text.contains(&"Message test-project"));
        assert!(!text.iter().any(|s| s.contains(ROUTE)));
        assert!(runtime.find(&format!("feed-content-{ROUTE}")).is_some(), "feed identity stays keyed by route");

        fn task_view(s: &AppState, _: &mut Cx<AppState>) -> El {
            tasks_panel(s, &BoardTheme::new(false), &Kit::neutral(false))
        }
        let mut state = AppState::new(true);
        state.channels.insert(0, crate::models::Channel {
            path: ROUTE.into(),
            name: Some("test-project".into()),
            is_private: Some(true),
            ..Default::default()
        });
        state.task_channel_filter = Some(ROUTE.into());
        let mut runtime = Runtime::new(state, task_view, (1180.0, 740.0), Env::new(false, 1.0));
        runtime.frame(0.0);
        let elements = runtime.elements();
        assert!(elements.iter().any(|e| e.text.as_deref() == Some("No tasks in test-project")));
        assert!(elements.iter().any(|e| e.text.as_deref() == Some("test-project")));
        assert!(!elements.iter().filter_map(|e| e.text.as_ref()).any(|s| s.contains(ROUTE)));
    }

    #[test]
    fn sender_avatar_fits_uncropped_agent_and_keeps_legacy_circle() {
        type Fixtures = (Message, Message, HashMap<String, Pixels>);
        fn avatar_view(data: &Fixtures, _: &mut Cx<Fixtures>) -> El {
            let th = BoardTheme::new(false);
            col()
                .child(sender_avatar(&data.0, 40.0, &data.2, &th).key("uncropped-avatar"))
                .child(sender_avatar(&data.1, 40.0, &data.2, &th).key("legacy-avatar"))
        }

        let mut json = serde_json::json!({
            "id": "1", "channel": "general", "author": "Dot", "agent": "dot",
            "text": "Hi", "createdAt": "2026-12-11T17:15:00Z", "avatar": "/dot.png",
        });
        let legacy = serde_json::from_value::<Message>(json.clone()).unwrap();
        json["avatarCrop"] = serde_json::json!(false);
        let uncropped = serde_json::from_value::<Message>(json).unwrap();
        let src = Pixels::from_rgba(4, 2, vec![255, 0, 0, 90].repeat(8));
        let remote = HashMap::from([("/dot.png".to_string(), src)]);
        let mut runtime = Runtime::new(
            (uncropped, legacy, remote),
            avatar_view,
            (90.0, 120.0),
            Env::new(false, 1.0),
        );
        let frame = runtime.frame_snapshot(0.0);
        let elements = runtime.elements();
        let image_for = |key: &str| {
            frame
                .snapshot
                .commands
                .iter()
                .find_map(|command| match command {
                    PaintCommand::Image {
                        element_index: Some(i),
                        rect,
                        crop,
                        rgba8,
                        ..
                    } if elements[*i].key.as_deref() == Some(key) => {
                        Some(([rect[2], rect[3]], *crop, rgba8[3]))
                    }
                    _ => None,
                })
                .unwrap()
        };
        assert_eq!(
            image_for("uncropped-avatar"),
            ([40.0, 20.0], [0.0, 0.0, 1.0, 1.0], 90)
        );
        assert_eq!(
            image_for("legacy-avatar"),
            ([40.0, 40.0], [0.25, 0.0, 0.75, 1.0], 90)
        );
        assert!(!frame.snapshot.commands.iter().any(|command| matches!(
            command,
            PaintCommand::Border { element_index: Some(i), .. }
                if elements[*i].key.as_deref() == Some("uncropped-avatar")
        )));
        assert!(frame.snapshot.commands.iter().any(|command| matches!(
            command,
            PaintCommand::Border { element_index: Some(i), .. }
                if elements[*i].key.as_deref() == Some("legacy-avatar")
        )));
    }

    #[test]
    fn inline_reply_stays_in_channel_and_cancel_keeps_draft() {
        let mut state = AppState::new(true);
        state.set_inline_replies(true);
        state.channel_composer = TextEdit::new("keep my draft");
        let mut runtime = Runtime::new(state, view, (1180.0, 900.0), Env::new(false, 1.0));
        runtime.frame(0.0);
        let (x, y) = runtime.find("msg-inner-7").unwrap();
        runtime.pointer_move(x, y);
        runtime.frame(0.016);
        runtime.click("msg-reply-btn-7");
        runtime.frame(0.016);
        assert_eq!(runtime.state.reply_target.as_ref().map(|target| target.0.as_str()), Some("7"));
        assert!(runtime.find("inline-reply-banner").is_some());
        assert!(runtime.state.selected_thread.is_none());
        runtime.click("cancel-inline-reply");
        runtime.frame(0.016);
        assert!(runtime.find("inline-reply-banner").is_none());
        assert_eq!(runtime.state.channel_composer.text, "keep my draft");

        let root = runtime.state.feeds["general"].iter().find(|item| item.id == "7").unwrap().clone();
        runtime.state.reply_from_feed(&root);
        runtime.state.send_channel_message();
        let reply = runtime.state.feeds["general"].last().unwrap();
        assert_eq!(reply.reply_to.as_ref().map(|target| target.id.as_str()), Some("7"));
        assert!(runtime.state.reply_target.is_none());

        runtime.update(|state, _| {
            state.set_inline_replies(false);
            state.reply_from_feed(&root);
        });
        runtime.frame(0.016);
        assert_eq!(runtime.state.selected_thread.as_deref(), Some("7"));
        assert!(runtime.find("thread-composer").is_some());
    }

    #[test]
    fn hover_toolbar_stays_visible_through_button_gaps_and_padding() {
        let mut runtime = Runtime::new(
            AppState::new(true),
            test_view,
            (640.0, 420.0),
            Env::new(false, 1.0),
        );
        runtime.frame(0.0);
        let (x, y) = runtime.find("msg-inner-7").unwrap();
        runtime.pointer_move(x, y);
        runtime.frame(0.016);
        let (toolbar, _) = runtime.presented("msg-actions-7").unwrap();
        let (left, _) = runtime.presented("quick-reaction-7-👍").unwrap();
        let (right, _) = runtime.presented("quick-reaction-7-❤️").unwrap();
        let gap = (left[0] + left[2] + right[0]) / 2.0;
        let above_row = toolbar[1] + 10.0;
        for x in [left[0] + left[2] / 2.0, gap, right[0] + right[2] / 2.0] {
            runtime.pointer_move(x, above_row);
            runtime.frame(0.016);
            assert!(runtime.find("msg-actions-7").is_some());
        }
        runtime.pointer_move(toolbar[0] + 2.0, above_row);
        runtime.frame(0.016);
        assert!(runtime.find("msg-actions-7").is_some());
        runtime.pointer_move(8.0, 8.0);
        runtime.frame(0.016);
        assert!(runtime.find("msg-actions-7").is_none());
    }

    #[test]
    fn hover_toolbar_opens_picker_and_only_populated_badges_show() {
        let mut runtime = Runtime::new(AppState::new(true), test_view, (640.0, 420.0), Env::new(false, 1.0));
        runtime.frame(0.0);
        assert!(runtime.find("reactions-7").is_none());
        assert!(runtime.find("msg-react-btn-7").is_none());

        let (x, y) = runtime.find("msg-inner-7").unwrap();
        runtime.pointer_move(x, y);
        runtime.frame(0.016);
        assert!(runtime.find("msg-reply-btn-7").is_some());
        let (toolbar, _) = runtime.presented("msg-actions-7").unwrap();
        let (message, _) = runtime.presented("msg-inner-7").unwrap();
        assert!((toolbar[1] + toolbar[3] / 2.0 - message[1]).abs() < 2.0);
        let (thumb_x, _) = runtime.find("quick-reaction-7-👍").unwrap();
        let (heart_x, _) = runtime.find("quick-reaction-7-❤️").unwrap();
        let (laugh_x, _) = runtime.find("quick-reaction-7-😂").unwrap();
        let (picker_x, _) = runtime.find("msg-react-btn-7").unwrap();
        assert!(thumb_x < heart_x && heart_x < laugh_x && laugh_x < picker_x);
        runtime.click("quick-reaction-7-👍");
        assert!(runtime.find("reaction-7-thumbs_up").is_some());
        runtime.click("quick-reaction-7-👍");
        assert!(runtime.find("reactions-7").is_none());
        runtime.click("msg-react-btn-7");
        runtime.click("reaction-option-🎉");
        assert!(runtime.find("reaction-7-🎉").is_some());
        assert!(runtime.find("reaction-7-heart").is_none());
        runtime.click("reaction-7-🎉");
        assert!(runtime.find("reactions-7").is_none());

        let (x, y) = runtime.find("msg-inner-r1").unwrap();
        runtime.pointer_move(x, y);
        runtime.frame(0.016);
        runtime.click("msg-react-btn-r1");
        runtime.click("reaction-option-🔥");
        assert!(runtime.find("reaction-r1-🔥").is_some());
    }

    #[test]
    fn hover_editor_saves_own_posts_and_replies_but_is_hidden_for_other_authors() {
        let mut state = AppState::new(true);
        state.selected_thread = Some("7".into());
        let mut runtime = Runtime::new(state, test_view, (640.0, 420.0), Env::new(false, 1.0));
        runtime.frame(0.0);
        let (x, y) = runtime.find("msg-inner-r1").unwrap();
        runtime.pointer_move(x, y);
        runtime.frame(0.016);
        assert!(runtime.find("msg-react-btn-r1").is_some());
        assert!(runtime.find("msg-edit-btn-r1").is_none());

        // The alternate fixture is an authored reply, as marked by the server.
        runtime.state.threads.get_mut("7").unwrap().replies[0].can_edit = true;
        runtime.frame(0.016);
        runtime.click("msg-edit-btn-r1");
        assert_eq!(runtime.state.modal_input.text, "I'll take it.");
        runtime.state.modal_input = TextEdit::new(" ");
        runtime.click("modal-submit");
        assert_eq!(runtime.state.edit_error.as_deref(), Some("Write a message before saving."));
        runtime.state.modal_input = TextEdit::new("I'll take it tomorrow.");
        runtime.click("modal-submit");
        assert_eq!(runtime.state.threads["7"].replies[0].text, "I'll take it tomorrow.");
        assert!(runtime.find("msg-edited-r1").is_some());

        let (x, y) = runtime.find("msg-inner-7").unwrap();
        runtime.pointer_move(x, y);
        runtime.frame(0.016);
        runtime.click("msg-edit-btn-7");
        assert_eq!(runtime.state.modal_input.text, "Pick up groceries for Sunday tacos");
        runtime.state.modal_input = TextEdit::new("Pick up groceries for Saturday tacos");
        runtime.click("modal-submit");
        assert_eq!(runtime.state.threads["7"].message.text, "Pick up groceries for Saturday tacos");
        assert!(runtime.find("msg-edited-7").is_some());
    }

    #[test]
    fn agent_mention_exposes_identity_in_desktop_message() {
        let mut runtime = Runtime::new(AppState::new(true), view, (1180.0, 740.0), Env::new(false, 1.0));
        runtime.frame(0.0);
        let link = runtime.elements().into_iter().find(|el|
            el.role == "link" && el.key.as_deref() == Some("#family-board-mention-0")
        ).expect("mock message renders dot as an inline mention link");
        assert_eq!(link.help.as_deref(), Some("dot from ChatGPT, Max Wiseman's assistant"));
    }

    #[test]
    fn feed_and_thread_follow_live_messages_only_when_at_the_bottom() {
        for thread in [false, true] {
            let mut state = AppState::new(true);
            let messages: Vec<_> = (0..36)
                .map(|i| {
                    let mut message = state.threads["7"].replies[0].clone();
                    message.id = format!("synthetic-{i}");
                    message.text = format!("Synthetic message {i}");
                    message
                })
                .collect();
            if thread {
                state.open_thread("7".into());
                state.threads.get_mut("7").unwrap().replies = messages.clone();
            } else {
                state.feeds.insert("general".into(), messages.clone());
            }
            let mut runtime = Runtime::new(state, view, (1180.0, 740.0), Env::new(false, 1.0));
            runtime.frame(0.0);
            let key = if thread { "thread-scroll-7" } else { "feed-scroll-general" };
            let (x, y) = runtime.find(key).unwrap();
            assert!(runtime.scroll_max_f64(key).unwrap().1 > 100.0, "{key} must overflow");
            assert_eq!(runtime.scroll_at_bottom(key), Some(true), "{key} opens at bottom");

            let push = |runtime: &mut Runtime<AppState>, index: usize| {
                runtime.update(|state, _| {
                    let mut updated = if thread {
                        state.threads["7"].replies.clone()
                    } else {
                        state.feeds["general"].clone()
                    };
                    let mut message = messages[0].clone();
                    message.id = format!("incoming-{index}");
                    updated.push(message);
                    let event = if thread {
                        BgEvent::Thread {
                            id: "7".into(),
                            result: Ok(ThreadDetail {
                                message: state.threads["7"].message.clone(),
                                replies: updated,
                            }),
                        }
                    } else {
                        BgEvent::Feed {
                            channel: "general".into(),
                            inline: false,
                            result: Ok(updated),
                        }
                    };
                    state.tx.send(event).unwrap();
                    state.poll_events();
                });
                runtime.frame(0.016);
            };

            let before = runtime.scroll_offset_f64(key).unwrap().1;
            push(&mut runtime, 0);
            assert_eq!(runtime.scroll_at_bottom(key), Some(true), "{key} follows arrival");
            assert!(runtime.scroll_offset_f64(key).unwrap().1 > before);
            runtime.wheel_xy(x, y, 0.0, 160.0);
            runtime.frame(0.016);
            assert_eq!(runtime.scroll_at_bottom(key), Some(false), "{key} scrolled up");
            runtime.wheel_ended();
            for _ in 0..120 {
                runtime.frame(0.016);
            }
            let reading = runtime.scroll_offset_f64(key).unwrap().1;
            push(&mut runtime, 1);
            let after = runtime.scroll_offset_f64(key).unwrap().1;
            assert!((after - reading).abs() < 1.0, "{key} reading offset {reading} shifted to {after}");
            assert_eq!(runtime.scroll_at_bottom(key), Some(false), "{key} stays put");
        }
    }
}
