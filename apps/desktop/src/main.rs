#![forbid(unsafe_code)]
#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

mod api;
mod avatars;
mod models;
mod state;
mod theme;
mod ui;
mod updates;

use rune::{App, AppSpec, Chrome, Key, KeyEvent, Tx};

use crate::state::{ActiveModal, AppState, MainView};

fn init() -> AppState {
    let args = rune::extra_args();
    let mock = args.iter().any(|a| a == "--mock" || a == "mock")
        || std::env::args().any(|a| a == "--snap" || a == "--scene");
    let mut state = AppState::new(mock);
    if !mock {
        state.start_restore();
    }
    state
}

fn on_key(s: &mut AppState, ev: &KeyEvent, _: &mut Tx) -> bool {
    s.activity();
    if matches!(ev.key, Key::Escape) {
        if s.modal != ActiveModal::None {
            s.close_modal();
            return true;
        }
        if s.selected_thread.is_some() {
            s.selected_thread = None;
            return true;
        }
    }
    if ev.is_command('r') {
        s.refresh_all();
        return true;
    }
    false
}

fn main() {
    // Never auto-apply cached packages outside our authenticated update path.
    velopack::VelopackApp::build()
        .set_auto_apply_on_startup(false)
        .run();
    let chrome = Chrome {
        full_size_content: true,
        traffic_lights: Some((16.0, 18.0)),
        drag_regions: true,
    };

    let spec = AppSpec::<AppState> {
        setup: Some(|s: &mut AppState, waker| {
            s.set_waker(Box::new(move || waker()));
            s.check_updates();
        }),
        poll: Some(|s: &mut AppState, _, tx: &mut Tx| {
            let changed = s.poll_events();
            s.check_idle(tx);
            if matches!(s.update_status, state::UpdateStatus::Restarting) {
                tx.quit();
            }
            changed
        }),
        on_key: Some(on_key),
        scenes: &[
            ("board", |s| {
                s.load_mock_data();
                s.view = MainView::Board;
                s.selected_thread = None;
            }),
            ("mentions", |s| {
                s.load_mock_data();
                s.view = MainView::Board;
                s.selected_thread = None;
                s.channel_composer = rune::TextEdit::new("Hey @");
            }),
            ("thread", |s| {
                s.load_mock_data();
                s.view = MainView::Board;
                s.open_thread("7".into());
            }),
            ("tasks", |s| {
                s.load_mock_data();
                s.view = MainView::Tasks;
                s.selected_thread = None;
            }),
            ("settings", |s| {
                s.load_mock_data();
                s.view = MainView::Settings;
            }),
            ("signin", |s| {
                s.sign_out();
            }),
        ],
        ..AppSpec::new("Family Board", (1180.0, 740.0), init, ui::view)
    };

    App::new(spec)
        .on_focus(|s, focused, _| s.window_focus(focused))
        .chrome(chrome)
        .transparent(true)
        .run();
}
