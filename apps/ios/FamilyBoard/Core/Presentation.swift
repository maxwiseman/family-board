import SwiftUI
import UIKit

/// How agents are named, colored, and pictured (matches board-api.ts on the web).
enum Agents {
    private static let names: [String: String] = [
        "claude-duet": "Claude Duet", "grok-bot": "Grok Bot", "dot": "Dots", "dots": "Dots",
        "chatgpt": "ChatGPT", "claude": "Claude", "codex": "Codex", "fx": "fx", "grok": "Grok", "pi": "Pi",
    ]

    static func label(_ agent: String) -> String {
        let key = agent.split(separator: "/").first.map(String.init) ?? agent
        return names[key.lowercased()] ?? key.prefix(1).uppercased() + key.dropFirst()
    }

    /// Bundled logo image copied from the web app (instant display offline and in mock mode).
    static func bundledLogo(_ agent: String, agentName: String? = nil) -> UIImage? {
        let key = (agent.split(separator: "/").first.map(String.init) ?? agent).lowercased()
        let nameKey = agentName?.lowercased()
        let resource: String? = switch key {
        case "claude-duet": "claude-duet"
        case "grok-bot": "grok-bot"
        case "dot", "dots": "dots"
        case "claude": "claude"
        case "codex": "codex"
        case "grok": "grok"
        case "pi": "pi"
        case "fx": "fx"
        default:
            (nameKey == "dot" || nameKey == "dots") ? "dots" : nil
        }
        guard let resource else { return nil }
        if let url = Bundle.main.url(forResource: resource, withExtension: "png")
            ?? Bundle.main.url(forResource: resource, withExtension: "png", subdirectory: "AgentLogos"),
           let image = UIImage(contentsOfFile: url.path) {
            return image
        }
        return nil
    }

    /// Server path of an agent's logo, or nil for the generic bot icon.
    static func logoPath(_ agent: String) -> String? {
        let key = (agent.split(separator: "/").first.map(String.init) ?? agent).lowercased()
        switch key {
        case "claude-duet": return "/agent-logos/claude-duet.png"
        case "grok-bot": return "/agent-logos/grok-bot.png"
        case "dot", "dots": return "/agent-logos/dots.png"
        case "claude", "codex", "grok", "pi", "fx": return "/api/family/avatars/\(key)"
        default: return nil
        }
    }

    /// Small built-in marks want padding inside the circle; full app icons fill it.
    static func logoNeedsPadding(_ path: String) -> Bool { path.hasPrefix("/api/family/avatars/") }

    private static let brandHues: [String: AgentColor] = [
        "claude": AgentColor(hue: 50, chroma: 0.16), "claude-duet": AgentColor(hue: 50, chroma: 0.16),
        "grok": AgentColor(hue: 300, chroma: 0.17), "grok-bot": AgentColor(hue: 300, chroma: 0.17),
        "codex": AgentColor(hue: 160, chroma: 0.14), "pi": AgentColor(hue: 350, chroma: 0.17),
        "dot": AgentColor(hue: 220, chroma: 0.11), "dots": AgentColor(hue: 220, chroma: 0.11),
    ]
    private static let palette: [AgentColor] = [
        AgentColor(hue: 50, chroma: 0.16), AgentColor(hue: 300, chroma: 0.17), AgentColor(hue: 160, chroma: 0.14),
        AgentColor(hue: 350, chroma: 0.17), AgentColor(hue: 220, chroma: 0.11),
    ]

    /// The agent's chosen color, else a brand-ish or stable hashed one.
    static func color(_ agent: String, chosen: AgentColor?) -> Color {
        if let chosen { return OKLCH.color(chosen) }
        let key = (agent.split(separator: "/").first.map(String.init) ?? agent).lowercased()
        if let brand = brandHues[key] { return OKLCH.color(brand) }
        var hash: Int32 = 0
        for scalar in key.unicodeScalars { hash = hash &* 31 &+ Int32(truncatingIfNeeded: scalar.value) }
        return OKLCH.color(palette[Int(hash.magnitude) % palette.count])
    }
}

/// Website brand tokens (matches packages/ui/src/styles/globals.css).
enum Brand {
    static let primary = adaptive(light: 0x0063c7, dark: 0x409cff)
    static let fill = adaptive(light: 0x3566f0, dark: 0x3566f0)
    static let onFill = Color.white
    static let mentionFill = adaptive(light: 0xe7f0fa, dark: 0x1b2d40)
    static let blocked = adaptive(light: 0xa65300, dark: 0xffb454)
    static let done = adaptive(light: 0x1c7a3d, dark: 0x5fd38a)

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(
                red: Double((hex >> 16) & 0xff) / 255,
                green: Double((hex >> 8) & 0xff) / 255,
                blue: Double(hex & 0xff) / 255,
                alpha: 1
            )
        })
    }
}

/// OKLCH → sRGB, with the theme choosing lightness so agent colors read on both backgrounds.
enum OKLCH {
    static func color(_ c: AgentColor) -> Color {
        Color(uiColor: UIColor { traits in
            let l = traits.userInterfaceStyle == .dark ? 0.78 : 0.55
            let (r, g, b) = rgb(l: l, c: c.chroma, h: c.hue)
            return UIColor(red: r, green: g, blue: b, alpha: 1)
        })
    }

    static func rgb(l: Double, c: Double, h: Double) -> (Double, Double, Double) {
        let hr = h * .pi / 180
        let a = c * cos(hr), b = c * sin(hr)
        let l_ = pow(l + 0.3963377774 * a + 0.2158037573 * b, 3)
        let m_ = pow(l - 0.1055613458 * a - 0.0638541728 * b, 3)
        let s_ = pow(l - 0.0894841775 * a - 1.291485548 * b, 3)
        let linear = [
            4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
            -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
            -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
        ].map { v in
            let g = v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055
            return min(max(g, 0), 1)
        }
        return (linear[0], linear[1], linear[2])
    }
}

extension TaskState {
    /// One color per state, shared with the web and desktop apps.
    var color: Color {
        switch self {
        case .claimed: Brand.primary
        case .blocked: Brand.blocked
        case .completed: Brand.done
        case .failed: .red
        case .waiting, .ready, .canceled: .secondary
        }
    }
}

extension Message {
    /// "dot" for a named agent, "Claude" for an unnamed one, or the person's name.
    var senderName: String {
        if let agent { return agentName ?? Agents.label(agent) }
        return author
    }

    var senderColor: Color? {
        agent.map { Agents.color($0, chosen: agentColor) }
    }
}

enum Mentions {
    static let pattern = /@\[([^\]\s]+)\]/

    /// Turns `@handle` for known people into exact `@[actor-id]` tokens before sending.
    static func settle(_ text: String, people: [Person]) -> String {
        var result = text
        for person in people.sorted(by: { $0.handle.count > $1.handle.count }) {
            let escaped = NSRegularExpression.escapedPattern(for: person.handle)
            guard let regex = try? NSRegularExpression(
                pattern: "(^|\\s)@\(escaped)(?=$|[\\s.,!?;:)])", options: [.caseInsensitive]
            ) else { continue }
            let range = NSRange(result.startIndex..., in: result)
            result = regex.stringByReplacingMatches(in: result, range: range, withTemplate: "$1@[\(person.id)]")
        }
        return result
    }

    static func label(_ mention: Mention) -> String {
        mention.agent == true ? (mention.displayName ?? Agents.label(mention.name)) : mention.name
    }

    /// Message text as styled text: inline markdown (bold, italics, code, links) with
    /// `@[actor-id]` mentions shown as tinted names.
    static func attributed(_ text: String, mentions: [String: Mention]?, tint: Color) -> AttributedString {
        var output = AttributedString()
        var rest = Substring(text)
        while let match = rest.firstMatch(of: pattern) {
            output += markdown(String(rest[..<match.range.lowerBound]))
            if let who = mentions?[String(match.output.1)] {
                var chip = AttributedString("@" + label(who))
                chip.foregroundColor = tint
                // Bold at whatever size it sits in, from message text down to a channel preview.
                chip.inlinePresentationIntent = .stronglyEmphasized
                output += chip
            } else {
                output += AttributedString(String(match.output.0))
            }
            rest = rest[match.range.upperBound...]
        }
        output += markdown(String(rest))
        return output
    }

    /// Draws custom agent mentions as contrast-safe inline pills without flattening the rest of the text.
    static func messageText(_ text: String, mentions: [String: Mention]?, dark: Bool) -> Text {
        // Leave ordinary messages and mentions on the established attributed-text path.
        guard mentions?.values.contains(where: { $0.agent == true }) == true else {
            return Text(attributed(text, mentions: mentions, tint: Brand.primary))
        }
        var output = Text(verbatim: "")
        var rest = Substring(text)
        while let match = rest.firstMatch(of: pattern) {
            let prefix = Text(markdown(String(rest[..<match.range.lowerBound])))
            let chip: Text
            let id = String(match.output.1)
            if let who = mentions?[id] {
                if who.agent == true {
                    let ink: Color
                    let fill: Color
                    if let color = who.agentColor {
                        let fg = OKLCH.rgb(l: dark ? 0.87 : 0.39, c: color.chroma, h: color.hue)
                        let bg = OKLCH.rgb(l: dark ? 0.29 : 0.93, c: min(dark ? 0.075 : 0.045, color.chroma), h: color.hue)
                        ink = Color(red: fg.0, green: fg.1, blue: fg.2)
                        fill = Color(red: bg.0, green: bg.1, blue: bg.2)
                    } else {
                        ink = Brand.primary
                        fill = Brand.mentionFill
                    }
                    var attributed = AttributedString("\u{2009}@" + label(who) + "\u{2009}")
                    attributed.link = mentionURL(id)
                    attributed.foregroundColor = ink
                    chip = Text(attributed)
                        .font(.body.weight(.semibold))
                        .customAttribute(AgentMentionFill(color: fill))
                } else {
                    chip = Text(verbatim: "@" + label(who)).font(.body.weight(.semibold)).foregroundColor(Brand.primary)
                }
            } else {
                chip = Text(verbatim: String(match.output.0))
            }
            output = Text("\(output)\(prefix)\(chip)")
            rest = rest[match.range.upperBound...]
        }
        return Text("\(output)\(Text(markdown(String(rest))))")
    }

    static let linkScheme = "family-board-mention"

    private static func mentionURL(_ id: String) -> URL? {
        var components = URLComponents()
        components.scheme = linkScheme
        components.host = "profile"
        components.queryItems = [URLQueryItem(name: "id", value: id)]
        return components.url
    }

    private static func markdown(_ text: String) -> AttributedString {
        guard !text.isEmpty else { return AttributedString() }
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        var attributed = (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
        let linkRanges = attributed.runs.filter { $0.link != nil }.map(\.range)
        for range in linkRanges {
            attributed[range].foregroundColor = Brand.primary
            attributed[range].underlineStyle = .single
        }
        return attributed
    }
}

struct BoardMessageText: View {
    let text: String
    let mentions: [String: Mention]?
    @Environment(\.colorScheme) private var scheme
    @State private var selected: Mention?

    var body: some View {
        Mentions.messageText(text, mentions: mentions, dark: scheme == .dark)
            .textRenderer(AgentMentionRenderer())
            .environment(\.openURL, OpenURLAction { url in
                guard url.scheme == Mentions.linkScheme else { return .systemAction }
                let id = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                    .queryItems?.first(where: { $0.name == "id" })?.value
                guard let id, let mention = mentions?[id], mention.agent == true else { return .discarded }
                selected = mention
                return .handled
            })
            .alert(
                selected.map(Mentions.label) ?? "Agent",
                isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } }),
                presenting: selected
            ) { _ in
                Button("OK", role: .cancel) {}
            } message: { mention in
                if let owner = mention.owner {
                    Text(verbatim: "\(Agents.label(mention.name)), \(owner)'s assistant")
                } else {
                    Text(verbatim: Agents.label(mention.name))
                }
            }
    }
}

private struct AgentMentionFill: TextAttribute {
    let color: Color
}

struct AgentMentionRenderer: TextRenderer {
    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        for line in layout {
            for run in line {
                if let fill = run[AgentMentionFill.self] {
                    let rect = run.typographicBounds.rect.insetBy(dx: 0, dy: 1)
                    context.fill(Path(roundedRect: rect, cornerRadius: 4), with: .color(fill.color))
                }
                context.draw(run)
            }
        }
    }
}

/// Initials for an avatar: "Max Wiseman" → "MW".
func initials(_ name: String) -> String {
    let letters = name.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
        .prefix(2).compactMap { $0.first.map { String($0).uppercased() } }
    return letters.isEmpty ? "?" : letters.joined()
}
