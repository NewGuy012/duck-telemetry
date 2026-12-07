import { clamp } from "./slice";

export type ColorScaleKind = "sequential" | "diverging";

export type ColormapPreset =
	| "mission"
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
		id: "mission",
		label: "Mission Control",
		description: "Ice–White–Amber–Crimson · Emerald–Silver–Crimson",
	},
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

type RGB = readonly [number, number, number];

const SEQUENTIAL_PRESETS: Record<ColormapPreset, readonly RGB[]> = {
	mission: [
		[56, 189, 248],
		[241, 245, 249],
		[245, 158, 11],
		[239, 68, 68],
	],
	telemetry: [
		[59, 130, 246],
		[34, 211, 238],
		[250, 204, 21],
		[244, 63, 94],
	],
	viridis: [
		[68, 1, 84],
		[49, 104, 142],
		[53, 183, 121],
		[253, 231, 37],
	],
	plasma: [
		[13, 8, 135],
		[156, 23, 158],
		[237, 121, 83],
		[240, 249, 33],
	],
	turbo: [
		[48, 18, 59],
		[40, 188, 235],
		[164, 252, 60],
		[251, 126, 33],
		[122, 4, 3],
	],
	thermal: [
		[51, 65, 85],
		[187, 55, 84],
		[249, 142, 9],
		[252, 255, 164],
	],
};

const DIVERGING_PRESETS: Record<ColormapPreset, readonly RGB[]> = {
	mission: [
		[52, 211, 153],
		[148, 163, 184],
		[239, 68, 68],
	],
	telemetry: [
		[16, 185, 129],
		[148, 163, 184],
		[244, 63, 94],
	],
	viridis: [
		[124, 58, 237],
		[148, 163, 184],
		[234, 179, 8],
	],
	plasma: [
		[56, 189, 248],
		[148, 163, 184],
		[249, 115, 22],
	],
	turbo: [
		[6, 182, 212],
		[148, 163, 184],
		[239, 68, 68],
	],
	thermal: [
		[59, 130, 246],
		[148, 163, 184],
		[249, 115, 22],
	],
};

function getStops(kind: ColorScaleKind, preset: ColormapPreset): readonly RGB[] {
	const map = kind === "diverging" ? DIVERGING_PRESETS : SEQUENTIAL_PRESETS;
	return map[preset] ?? map.telemetry;
}

export function interpolateScale(
	t: number,
	kind: ColorScaleKind,
	preset: ColormapPreset = "telemetry",
): string {
	const clamped = clamp(Number.isFinite(t) ? t : 0.5, 0, 1);
	const stops = getStops(kind, preset);
	const scaled = clamped * (stops.length - 1);
	const idx = Math.min(stops.length - 2, Math.floor(scaled));
	const f = scaled - idx;
	const a = stops[idx];
	const b = stops[idx + 1];
	const r = Math.round(a[0] + (b[0] - a[0]) * f);
	const g = Math.round(a[1] + (b[1] - a[1]) * f);
	const bl = Math.round(a[2] + (b[2] - a[2]) * f);
	return `rgb(${r},${g},${bl})`;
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

	if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };

	if (kind === "diverging") {
		const absMax = Math.max(Math.abs(min), Math.abs(max), 1e-6);
		return { min: -absMax, max: absMax };
	}

	return min === max ? { min: min - 0.5, max: max + 0.5 } : { min, max };
}

export function normalizeValue(value: number, min: number, max: number): number {
	if (!Number.isFinite(value) || max === min) return 0.5;
	return clamp((value - min) / (max - min), 0, 1);
}

export function buildLegendGradient(
	kind: ColorScaleKind,
	preset: ColormapPreset = "telemetry",
): string {
	const stops = getStops(kind, preset);
	const cssStops = stops.map(([r, g, b], idx) => {
		const pct = Math.round((idx / (stops.length - 1)) * 100);
		return `rgb(${r},${g},${b}) ${pct}%`;
	});
	return `linear-gradient(90deg, ${cssStops.join(", ")})`;
}
