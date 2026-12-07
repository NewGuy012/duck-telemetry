import type { TelemetryColumn, XRangeFilter } from "../types/telemetry";

export interface SliceWindow {
	startPct: number;
	endPct: number;
}

export const FULL_SLICE: SliceWindow = { startPct: 0, endPct: 100 };
export const MIN_SLICE_SPAN_PCT = 0.5;

export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export function isSliceActive(slice?: SliceWindow | null): boolean {
	return Boolean(slice && (slice.startPct > 0.05 || slice.endPct < 99.95));
}

export function clampSliceWindow(startPct: number, endPct: number): SliceWindow {
	const lo = clamp(Math.min(startPct, endPct), 0, 100 - MIN_SLICE_SPAN_PCT);
	const hi = clamp(Math.max(startPct, endPct), lo + MIN_SLICE_SPAN_PCT, 100);
	return { startPct: lo, endPct: hi };
}

export function getAxisBounds(
	xArr: TelemetryColumn | undefined,
	rowCount: number,
): { xMin: number; xMax: number } {
	if (!xArr || rowCount <= 0) return { xMin: 0, xMax: 100 };
	let xMin = Number.POSITIVE_INFINITY;
	let xMax = Number.NEGATIVE_INFINITY;
	const len = Math.min(rowCount, xArr.length);
	for (let i = 0; i < len; i++) {
		const v = Number(xArr[i]);
		if (!Number.isFinite(v)) continue;
		if (v < xMin) xMin = v;
		if (v > xMax) xMax = v;
	}
	if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) {
		return { xMin: 0, xMax: 100 };
	}
	return { xMin, xMax: Math.max(xMax, xMin + 1e-6) };
}

export function rangeToSliceWindow(
	startVal: number,
	endVal: number,
	xMin: number,
	xMax: number,
): SliceWindow {
	const span = Math.max(xMax - xMin, 1e-6);
	const lo = ((Math.min(startVal, endVal) - xMin) / span) * 100;
	const hi = ((Math.max(startVal, endVal) - xMin) / span) * 100;
	return clampSliceWindow(lo, hi);
}

export function sliceWindowToRange(
	slice: SliceWindow | undefined,
	xMin: number,
	xMax: number,
): { startVal: number; endVal: number } {
	const span = Math.max(xMax - xMin, 1e-6);
	const sPct = slice?.startPct ?? 0;
	const ePct = slice?.endPct ?? 100;
	return {
		startVal: xMin + (sPct / 100) * span,
		endVal: xMin + (ePct / 100) * span,
	};
}

export function formatAxisValue(v: number): string {
	if (!Number.isFinite(v)) return "—";
	return Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
}

export function formatAxisRange(
	startX: number,
	endX: number,
	unit: string,
): string {
	if (!Number.isFinite(startX) || !Number.isFinite(endX)) return "—";
	const s = formatAxisValue(startX);
	const e = formatAxisValue(endX);
	const suffix = unit ? ` ${unit}` : "";
	return s === e ? `${s}${suffix}` : `${s}–${e}${suffix}`;
}

export function countFlaggedRows(
	flagArr: TelemetryColumn | undefined,
	xArr: TelemetryColumn | undefined,
	rowCount: number,
	rangeFilter?: XRangeFilter,
): number {
	if (!flagArr || rowCount <= 0) return 0;
	const len = Math.min(rowCount, flagArr.length);
	let count = 0;
	for (let i = 0; i < len; i++) {
		if (Number(flagArr[i]) < 1) continue;
		if (rangeFilter && xArr) {
			const xv = Number(xArr[i]);
			if (!Number.isFinite(xv) || xv < rangeFilter.startVal || xv > rangeFilter.endVal) {
				continue;
			}
		}
		count++;
	}
	return count;
}
