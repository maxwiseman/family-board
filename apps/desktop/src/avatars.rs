use std::collections::HashMap;
use std::sync::OnceLock;

use rune::Pixels;

struct DecodedPng {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

fn decode_png(bytes: &[u8]) -> Option<DecodedPng> {
    let mut decoder = png::Decoder::new(bytes);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).ok()?;
    let raw = &buf[..info.buffer_size()];
    let rgba = match info.color_type {
        png::ColorType::Rgba => raw.to_vec(),
        png::ColorType::Rgb => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for chunk in raw.chunks_exact(3) {
                out.extend_from_slice(&[chunk[0], chunk[1], chunk[2], 255]);
            }
            out
        }
        png::ColorType::GrayscaleAlpha => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for chunk in raw.chunks_exact(2) {
                out.extend_from_slice(&[chunk[0], chunk[0], chunk[0], chunk[1]]);
            }
            out
        }
        png::ColorType::Grayscale => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for &g in raw {
                out.extend_from_slice(&[g, g, g, 255]);
            }
            out
        }
        png::ColorType::Indexed => return None,
    };
    Some(DecodedPng {
        width: info.width,
        height: info.height,
        rgba,
    })
}

fn store() -> &'static HashMap<&'static str, Pixels> {
    static LOGOS: OnceLock<HashMap<&'static str, Pixels>> = OnceLock::new();
    LOGOS.get_or_init(|| {
        let raw: &[(&str, &[u8])] = &[
            ("claude", include_bytes!("../assets/agent-logos/claude.png")),
            ("claude-duet", include_bytes!("../assets/agent-logos/claude-duet.png")),
            ("codex", include_bytes!("../assets/agent-logos/codex.png")),
            ("dots", include_bytes!("../assets/agent-logos/dots.png")),
            ("fx", include_bytes!("../assets/agent-logos/fx.png")),
            ("grok", include_bytes!("../assets/agent-logos/grok.png")),
            ("grok-bot", include_bytes!("../assets/agent-logos/grok-bot.png")),
            ("pi", include_bytes!("../assets/agent-logos/pi.png")),
        ];
        let mut map = HashMap::new();
        for (name, bytes) in raw {
            if let Some(img) = decode_png(bytes) {
                let pixels = Pixels::from_rgba(img.width, img.height, img.rgba);
                map.insert(*name, pixels);
            }
        }
        map
    })
}

pub fn agent_logo_pixels(agent: &str, agent_name: Option<&str>) -> Option<&'static Pixels> {
    let key = agent.split('/').next().unwrap_or(agent).to_ascii_lowercase();
    let name_lower = agent_name.map(|s| s.to_ascii_lowercase());
    let asset = match key.as_str() {
        "claude-duet" => Some("claude-duet"),
        "grok-bot" => Some("grok-bot"),
        "dot" | "dots" => Some("dots"),
        "claude" => Some("claude"),
        "codex" => Some("codex"),
        "grok" => Some("grok"),
        "pi" => Some("pi"),
        "fx" => Some("fx"),
        _ => match name_lower.as_deref() {
            Some("dot" | "dots") => Some("dots"),
            _ => None,
        },
    }?;
    store().get(asset)
}
