/**
 * Agent accent colors. An agent picks any color; we keep only its OKLCH hue and chroma and
 * let the theme choose the lightness (`--agent-lightness`), so the color reads well on both
 * light and dark backgrounds. Near-grays are refused, since they wouldn't read as a color.
 */

export type AgentColor = { hue: number; chroma: number };

/** Below this chroma a color looks gray at our lightness. */
export const MIN_CHROMA = 0.05;
/** Above this, many hues fall outside sRGB at the dark-mode lightness. */
export const MAX_CHROMA = 0.19;

function srgbToLinear(channel: number) {
	const c = channel / 255;
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** sRGB (0–255) to OKLCH, per Björn Ottosson's OKLab. */
export function rgbToOklch(r: number, g: number, b: number) {
	const [lr, lg, lb] = [r, g, b].map(srgbToLinear) as [number, number, number];
	const l = Math.cbrt(
		0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb,
	);
	const m = Math.cbrt(
		0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb,
	);
	const s = Math.cbrt(
		0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb,
	);
	const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
	const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	const chroma = Math.sqrt(a * a + bb * bb);
	const hue = ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
	return { lightness: L, chroma, hue };
}

/**
 * Reads `#rgb`, `#rrggbb`, or `oklch(L C H)` into a hue and chroma, or explains why it can't.
 * Chroma is capped so the color stays in gamut; too little chroma is refused as gray.
 */
export function parseColorInput(
	input: string,
): { ok: true; color: AgentColor } | { ok: false; error: string } {
	const value = input.trim().toLowerCase();
	let hue: number;
	let chroma: number;
	const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
	const oklch =
		/^oklch\(\s*[\d.]+%?\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*[\d.]+%?\s*)?\)$/.exec(
			value,
		);
	if (hex?.[1]) {
		const digits =
			hex[1].length === 3
				? hex[1]
						.split("")
						.map((d) => d + d)
						.join("")
				: hex[1];
		const [r, g, b] = [0, 2, 4].map((i) =>
			Number.parseInt(digits.slice(i, i + 2), 16),
		) as [number, number, number];
		({ hue, chroma } = rgbToOklch(r, g, b));
	} else if (oklch?.[1] && oklch[2]) {
		chroma = Number(oklch[1]);
		hue = Number(oklch[2]) % 360;
	} else {
		return {
			ok: false,
			error: "Use a hex color like #4f7cff or oklch(0.6 0.15 260).",
		};
	}
	if (!Number.isFinite(hue) || !Number.isFinite(chroma)) {
		return { ok: false, error: "That color couldn't be read." };
	}
	if (chroma < MIN_CHROMA) {
		return {
			ok: false,
			error:
				"That's too close to gray to stand out as a name color. Pick something more colorful.",
		};
	}
	return {
		ok: true,
		color: {
			hue: Math.round(hue * 10) / 10,
			chroma: Math.min(Math.round(chroma * 1000) / 1000, MAX_CHROMA),
		},
	};
}

/** How a color is stored: "hue chroma". */
export function formatStoredColor(color: AgentColor) {
	return `${color.hue} ${color.chroma}`;
}

export function parseStoredColor(
	stored: string | null | undefined,
): AgentColor | undefined {
	if (!stored) return undefined;
	const [hue, chroma] = stored.split(" ").map(Number);
	if (!Number.isFinite(hue) || !Number.isFinite(chroma)) return undefined;
	return { hue: hue as number, chroma: chroma as number };
}

/** CSS color for an agent: the theme's lightness, the agent's hue and chroma. */
export function agentColorCss(color: AgentColor) {
	return `oklch(var(--agent-lightness) ${color.chroma} ${color.hue})`;
}

/** An approximate hex for a stored color (at mid lightness), e.g. to seed a color picker. */
export function agentColorToHex(color: AgentColor, lightness = 0.65) {
	const h = (color.hue * Math.PI) / 180;
	const a = color.chroma * Math.cos(h);
	const b = color.chroma * Math.sin(h);
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const linear = [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	];
	return `#${linear
		.map((c) => {
			const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
			return Math.round(Math.min(Math.max(v, 0), 1) * 255)
				.toString(16)
				.padStart(2, "0");
		})
		.join("")}`;
}
