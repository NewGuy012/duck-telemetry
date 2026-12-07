export type ColorScaleKind = "sequential" | "diverging";

interface RGB {
	r: number;
	g: number;
	b: number;
}

const SEQUENTIAL_STOPS: RGB[] = [
	{ r: 59, g: 130, b: 246 }, // cobalt
	{ r: 34, g: 211, b: 238 }, // cyan
	{ r: 250, g: 204, b: 21 }, // amber
	{ r: 244, g: 63, b: 94 }, // rose
];

const DIVERGING_STOPS: RGB[] = [
	{ r: 16, g: 185, b: 129 }, // emerald (negative / gain)
	{ r: 148, g: 163, b: 184 }, // slate-400 (neutral 0)
	{ r: 244, g: 63, b: 94 }, // rose (positive / loss)
];

function lerpColor(a: RGB, b: RGB, t: number): string {
	const r = Math.round(a.r + (b.r - a.r) * t);
	const g = Math.round(a.g + (b.g - a.g) * t);
	const bl = Math.round(a.b + (b.b - a.b) * t);
	return `rgb(${r},${g},${bl})`;
}

export function interpolateScale(t: number, kind: ColorScaleKind): string {
	const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0.5));
	const stops = kind === "diverging" ? DIVERGING_STOPS : SEQUENTIAL_STOPS;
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

export function buildLegendGradient(kind: ColorScaleKind): string {
	if (kind === "diverging") {
		return "linear-gradient(90deg, rgb(16,185,129) 0%, rgb(148,163,184) 50%, rgb(244,63,94) 100%)";
	}
	return "linear-gradient(90deg, rgb(59,130,246) 0%, rgb(34,211,238) 33%, rgb(250,204,21) 66%, rgb(244,63,94) 100%)";
}
