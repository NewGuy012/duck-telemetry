export type ColorScaleKind = "sequential" | "diverging";

export type ColormapPreset =
	| "telemetry"
	| "viridis"
	| "plasma"
	| "turbo"
	| "thermal";

export interface ColormapOption {
	id: ColormapPreset;
	label: string;
	description: string;
}

export const COLORMAP_OPTIONS: ColormapOption[] = [
	{
		id: "telemetry",
		label: "Telemetry Classic",
		description: "Cobalt–Cyan–Amber–Rose · Emerald–Slate–Rose",
	},
	{
		id: "viridis",
		label: "Viridis",
		description: "Perceptually uniform purple–teal–gold",
	},
	{
		id: "plasma",
		label: "Plasma",
		description: "High-contrast indigo–magenta–amber",
	},
	{
		id: "turbo",
		label: "Turbo",
		description: "Full-spectrum blue–cyan–yellow–red",
	},
	{
		id: "thermal",
		label: "Thermal Inferno",
		description: "Slate–crimson–orange–cream",
	},
];

interface RGB {
	r: number;
	g: number;
	b: number;
}

const SEQUENTIAL_PRESETS: Record<ColormapPreset, RGB[]> = {
	telemetry: [
		{ r: 59, g: 130, b: 246 }, // cobalt
		{ r: 34, g: 211, b: 238 }, // cyan
		{ r: 250, g: 204, b: 21 }, // amber
		{ r: 244, g: 63, b: 94 }, // rose
	],
	viridis: [
		{ r: 68, g: 1, b: 84 },
		{ r: 49, g: 104, b: 142 },
		{ r: 53, g: 183, b: 121 },
		{ r: 253, g: 231, b: 37 },
	],
	plasma: [
		{ r: 13, g: 8, b: 135 },
		{ r: 156, g: 23, b: 158 },
		{ r: 237, g: 121, b: 83 },
		{ r: 240, g: 249, b: 33 },
	],
	turbo: [
		{ r: 48, g: 18, b: 59 },
		{ r: 40, g: 188, b: 235 },
		{ r: 164, g: 252, b: 60 },
		{ r: 251, g: 126, b: 33 },
		{ r: 122, g: 4, b: 3 },
	],
	thermal: [
		{ r: 51, g: 65, b: 85 },
		{ r: 187, g: 55, b: 84 },
		{ r: 249, g: 142, b: 9 },
		{ r: 252, g: 255, b: 164 },
	],
};

const DIVERGING_PRESETS: Record<ColormapPreset, RGB[]> = {
	telemetry: [
		{ r: 16, g: 185, b: 129 }, // emerald (negative / gain)
		{ r: 148, g: 163, b: 184 }, // slate-400 (neutral 0)
		{ r: 244, g: 63, b: 94 }, // rose (positive / loss)
	],
	viridis: [
		{ r: 124, g: 58, b: 237 },
		{ r: 148, g: 163, b: 184 },
		{ r: 234, g: 179, b: 8 },
	],
	plasma: [
		{ r: 56, g: 189, b: 248 },
		{ r: 148, g: 163, b: 184 },
		{ r: 249, g: 115, b: 22 },
	],
	turbo: [
		{ r: 6, g: 182, b: 212 },
		{ r: 148, g: 163, b: 184 },
		{ r: 239, g: 68, b: 68 },
	],
	thermal: [
		{ r: 59, g: 130, b: 246 },
		{ r: 148, g: 163, b: 184 },
		{ r: 249, g: 115, b: 22 },
	],
};

function lerpColor(a: RGB, b: RGB, t: number): string {
	const r = Math.round(a.r + (b.r - a.r) * t);
	const g = Math.round(a.g + (b.g - a.g) * t);
	const bl = Math.round(a.b + (b.b - a.b) * t);
	return `rgb(${r},${g},${bl})`;
}

export function interpolateScale(
	t: number,
	kind: ColorScaleKind,
	preset: ColormapPreset = "telemetry",
): string {
	const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0.5));
	const stops =
		kind === "diverging"
			? DIVERGING_PRESETS[preset]
			: SEQUENTIAL_PRESETS[preset];
	const scaled = clamped * (stops.length - 1);
	const idx = Math.min(stops.length - 2, Math.floor(scaled));
	const localT = scaled - idx;
	return lerpColor(stops[idx], stops[idx + 1], localT);
}

export function computeScaleBounds(
	values: ArrayLike<number | string>,
	kind: ColorScaleKind,
): { min: number; max: number } {
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;

	for (let i = 0; i < values.length; i++) {
		const v = Number(values[i]);
		if (!Number.isFinite(v)) continue;
		if (v < min) min = v;
		if (v > max) max = v;
	}

	if (!Number.isFinite(min) || !Number.isFinite(max)) {
		return { min: 0, max: 1 };
	}

	if (kind === "diverging") {
		const absMax = Math.max(Math.abs(min), Math.abs(max), 1e-6);
		return { min: -absMax, max: absMax };
	}

	if (min === max) {
		return { min: min - 0.5, max: max + 0.5 };
	}

	return { min, max };
}

export function normalizeValue(
	value: number,
	min: number,
	max: number,
): number {
	if (!Number.isFinite(value) || max === min) return 0.5;
	return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

export function buildLegendGradient(
	kind: ColorScaleKind,
	preset: ColormapPreset = "telemetry",
): string {
	const stops =
		kind === "diverging"
			? DIVERGING_PRESETS[preset]
			: SEQUENTIAL_PRESETS[preset];
	const cssStops = stops.map((c, idx) => {
		const pct = Math.round((idx / (stops.length - 1)) * 100);
		return `rgb(${c.r},${c.g},${c.b}) ${pct}%`;
	});
	return `linear-gradient(90deg, ${cssStops.join(", ")})`;
}
