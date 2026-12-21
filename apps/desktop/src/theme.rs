use rune::{Color, Icon, color::hex, oklch, oklcha};
use rune_kit::Kit;

use crate::models::AgentColor;

/// Exact OKLCH color palette matching `packages/ui/src/styles/globals.css`.
#[derive(Clone, Copy)]
pub struct BoardTheme {
    pub dark: bool,
    pub sidebar: Color,
    pub sidebar_accent: Color,
    pub sidebar_hover: Color,
    pub sidebar_fg: Color,
    pub background: Color,
    pub foreground: Color,
    pub card: Color,
    pub muted: Color,
    pub muted_soft: Color,
    pub muted_fg: Color,
    pub primary: Color,
    pub primary_bright: Color,
    pub primary_fg: Color,
    pub mention_fill: Color,
    pub border: Color,
    pub input_border: Color,
    pub hover: Color,
    pub destructive: Color,
    pub destructive_bg: Color,
    pub success: Color,
    pub success_bg: Color,
    pub warning: Color,
    pub warning_bg: Color,
    pub scrim: Color,
}

impl BoardTheme {
    pub fn new(dark: bool) -> Self {
        if dark {
            Self {
                dark: true,
                sidebar: oklch(0.14, 0.0, 0.0),
                sidebar_accent: oklcha(1.0, 0.0, 0.0, 0.11),
                sidebar_hover: oklcha(1.0, 0.0, 0.0, 0.06),
                sidebar_fg: oklch(0.985, 0.0, 0.0),
                background: oklch(0.185, 0.0, 0.0),
                foreground: oklch(0.985, 0.0, 0.0),
                card: oklch(0.235, 0.0, 0.0),
                muted: oklch(0.28, 0.0, 0.0),
                muted_soft: oklcha(0.28, 0.0, 0.0, 0.52),
                muted_fg: oklch(0.72, 0.0, 0.0),
                primary: hex("#3566f0").expect("valid brand fill"),
                primary_bright: hex("#409cff").expect("valid brand ink"),
                primary_fg: Color::WHITE,
                mention_fill: hex("#1b2d40").expect("valid mention fill"),
                border: oklcha(1.0, 0.0, 0.0, 0.10),
                input_border: oklcha(1.0, 0.0, 0.0, 0.16),
                hover: oklcha(1.0, 0.0, 0.0, 0.06),
                destructive: oklch(0.704, 0.191, 22.216),
                destructive_bg: oklcha(0.704, 0.191, 22.216, 0.16),
                success: oklch(0.76, 0.14, 155.0),
                success_bg: oklcha(0.76, 0.14, 155.0, 0.16),
                warning: hex("#ffb454").expect("valid warning"),
                warning_bg: hex("#ffb454").expect("valid warning").alpha(0.14),
                scrim: oklcha(0.0, 0.0, 0.0, 0.58),
            }
        } else {
            Self {
                dark: false,
                sidebar: oklch(0.965, 0.0, 0.0),
                sidebar_accent: oklcha(1.0, 0.0, 0.0, 0.85),
                sidebar_hover: oklcha(0.145, 0.0, 0.0, 0.04),
                sidebar_fg: oklch(0.145, 0.0, 0.0),
                background: oklch(1.0, 0.0, 0.0),
                foreground: oklch(0.145, 0.0, 0.0),
                card: oklch(1.0, 0.0, 0.0),
                muted: oklch(0.962, 0.0, 0.0),
                muted_soft: oklch(0.972, 0.0, 0.0),
                muted_fg: oklch(0.556, 0.0, 0.0),
                primary: hex("#3566f0").expect("valid brand fill"),
                primary_bright: hex("#0063c7").expect("valid brand ink"),
                primary_fg: Color::WHITE,
                mention_fill: hex("#e7f0fa").expect("valid mention fill"),
                border: oklch(0.922, 0.0, 0.0),
                input_border: oklch(0.90, 0.0, 0.0),
                hover: oklcha(0.145, 0.0, 0.0, 0.04),
                destructive: oklch(0.577, 0.245, 27.325),
                destructive_bg: oklcha(0.577, 0.245, 27.325, 0.12),
                success: oklch(0.52, 0.15, 155.0),
                success_bg: oklcha(0.52, 0.15, 155.0, 0.12),
                warning: hex("#a65300").expect("valid warning"),
                warning_bg: hex("#a65300").expect("valid warning").alpha(0.12),
                scrim: oklcha(0.0, 0.0, 0.0, 0.35),
            }
        }
    }

    pub fn kit(&self) -> Kit {
        let mut kit = Kit::neutral(self.dark);
        kit.c.bg_accent = self.primary;
        kit.c.text_accent = self.primary_bright;
        kit.roles.link = Some(self.primary_bright);
        kit.c.icon_accent = self.primary_bright;
        kit.c.border_focus = self.primary_bright;
        kit.c.submit_fg = self.primary_fg;
        kit.c.submit_icon = self.primary_fg;
        kit
    }

    pub fn agent_color(&self, agent: &str, chosen: Option<AgentColor>) -> Color {
        let l = if self.dark { 0.78 } else { 0.55 };
        if let Some(c) = chosen {
            return oklch(l, c.chroma, c.hue);
        }
        let key = agent.split('/').next().unwrap_or(agent).to_ascii_lowercase();
        let (c, h) = match key.as_str() {
            "claude" | "claude-duet" => (0.16, 50.0),
            "grok" | "grok-bot" => (0.17, 300.0),
            "codex" => (0.14, 160.0),
            "pi" => (0.17, 350.0),
            "dot" | "dots" => (0.11, 220.0),
            _ => {
                let palette = [
                    (0.16, 50.0),
                    (0.17, 300.0),
                    (0.14, 160.0),
                    (0.17, 350.0),
                    (0.11, 220.0),
                ];
                let mut hash: u32 = 0;
                for b in key.bytes() {
                    hash = hash.wrapping_mul(31).wrapping_add(b as u32);
                }
                palette[(hash as usize) % palette.len()]
            }
        };
        oklch(l, c, h)
    }
}

// Tabler Icons (24×24 outline, stroke-width 2) matching the web app.

pub static HOUSE: Icon = Icon {
    name: "tabler-home",
    view: 24.0,
    body: r#"<path d="M5 12l-2 0l9 -9l9 9l-2 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static HASH: Icon = Icon {
    name: "tabler-hash",
    view: 24.0,
    body: r#"<path d="M5 9l14 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M5 15l14 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M11 4l-4 16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M17 4l-4 16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static LOCK: Icon = Icon {
    name: "tabler-lock",
    view: 24.0,
    body: r#"<path d="M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M8 11v-4a4 4 0 1 1 8 0v4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static CIRCLE_DASHED: Icon = Icon {
    name: "tabler-circle-dashed",
    view: 24.0,
    body: r#"<path d="M8.56 3.69a9 9 0 0 0 -2.92 1.95M3.69 8.56a9 9 0 0 0 -.69 3.44M3.69 15.44a9 9 0 0 0 1.95 2.92M8.56 20.31a9 9 0 0 0 3.44 .69M15.44 20.31a9 9 0 0 0 2.92 -1.95M20.31 15.44a9 9 0 0 0 .69 -3.44M20.31 8.56a9 9 0 0 0 -1.95 -2.92M15.44 3.69a9 9 0 0 0 -3.44 -.69" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static CIRCLE_DOT: Icon = Icon {
    name: "tabler-circle-dot",
    view: 24.0,
    body: r#"<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>"#,
};

pub static LIST_TODO: Icon = Icon {
    name: "tabler-list-check",
    view: 24.0,
    body: r#"<path d="M3.5 5.5l1.5 1.5l2.5 -2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M3.5 11.5l1.5 1.5l2.5 -2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M3.5 17.5l1.5 1.5l2.5 -2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M11 6l9 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M11 12l9 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M11 18l9 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static PLUS: Icon = Icon {
    name: "tabler-plus",
    view: 24.0,
    body: r#"<path d="M12 5l0 14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M5 12l14 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static SEARCH: Icon = Icon {
    name: "tabler-search",
    view: 24.0,
    body: r#"<circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="2" fill="none"/><path d="M21 21l-6 -6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static REFRESH: Icon = Icon {
    name: "tabler-refresh",
    view: 24.0,
    body: r#"<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static ARROW_UP: Icon = Icon {
    name: "tabler-arrow-up",
    view: 24.0,
    body: r#"<path d="M12 5l0 14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M18 11l-6 -6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M6 11l6 -6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static X_ICON: Icon = Icon {
    name: "tabler-x",
    view: 24.0,
    body: r#"<path d="M18 6l-12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static SETTINGS: Icon = Icon {
    name: "tabler-settings",
    view: 24.0,
    body: r#"<path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2" fill="none"/>"#,
};

pub static SPARKLES: Icon = Icon {
    name: "tabler-sparkles",
    view: 24.0,
    body: r#"<path d="M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2zm0 -12a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2zm-7 12a6 6 0 0 1 6 -6a6 6 0 0 1 -6 -6a6 6 0 0 1 -6 6a6 6 0 0 1 6 6z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static MESSAGE_SQUARE: Icon = Icon {
    name: "tabler-message",
    view: 24.0,
    body: r#"<path d="M8 9h8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M8 13h6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static CHECK: Icon = Icon {
    name: "tabler-check",
    view: 24.0,
    body: r#"<path d="M5 12l5 5l10 -10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static HAND: Icon = Icon {
    name: "tabler-ban",
    view: 24.0,
    body: r#"<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" fill="none"/><path d="M5.7 5.7l12.6 12.6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static PAPERCLIP: Icon = Icon {
    name: "tabler-paperclip",
    view: 24.0,
    body: r#"<path d="M15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3l6.5 -6.5a3 3 0 0 0 -6 -6l-6.5 6.5a4.5 4.5 0 0 0 9 9l6.5 -6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static SMILE_PLUS: Icon = Icon {
    name: "smile-plus",
    view: 24.0,
    body: r#"<path d="M22 11.1V12a10 10 0 1 1-10-10c.32 0 .63.01.95.04M16 5h6m-3-3v6M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

pub static REPLY: Icon = Icon {
    name: "tabler-arrow-back-up",
    view: 24.0,
    body: r#"<path d="M9 14l-4 -4l4 -4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M5 10h11a4 4 0 1 1 0 8h-1" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};
