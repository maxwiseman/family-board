use std::collections::HashMap;
use std::sync::OnceLock;

use rune::Pixels;

/// Decodes PNG, JPEG, WebP, or GIF image bytes into GPU-ready `rune::Pixels`.
/// Scales very large avatars down to fit 256×256, without cropping the source.
pub fn decode_image_bytes(bytes: &[u8]) -> Option<Pixels> {
    let img = image::load_from_memory(bytes).ok()?;
    let img = if img.width() > 256 || img.height() > 256 {
        img.resize(256, 256, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    Some(Pixels::from_rgba(w, h, rgba.into_raw()))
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
            if let Some(pixels) = decode_image_bytes(bytes) {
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

#[cfg(test)]
mod tests {
    use super::*;
    use image::ImageEncoder;

    #[test]
    fn scaling_remote_png_keeps_full_aspect_and_alpha() {
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(
                &[0, 255, 0, 70].repeat(512 * 256),
                512,
                256,
                image::ExtendedColorType::Rgba8,
            )
            .unwrap();

        let pixels = decode_image_bytes(&png).unwrap();
        assert_eq!(pixels.size(), (256, 128));
        assert_eq!(pixels.rgba()[3], 70);
    }
}
