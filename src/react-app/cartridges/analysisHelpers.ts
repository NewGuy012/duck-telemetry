import type { ControlDef, TelemetryColumn } from "../types/telemetry";
import { clamp, getAxisBounds } from "../utils/slice";

export type MetricMode = "max" | "min" | "maxAbs";

export interface ExtremeWindowResult {
	peakIndex: number;
	peakValue: number;
	startX: number;
	endX: number;
}

export interface FlagClusterResult {
	startX: number;
	endX: number;
	peakIndex: number;
	peakValue: number;
	pointCount: number;
}

function stepDecimals(step: number): number {
	const s = String(step);
	const dot = s.indexOf(".");
	return dot === -1 ? 0 : s.length - dot - 1;
}

function scoreMetric(val: number, mode: MetricMode): number {
	return mode === "max" ? val : mode === "min" ? -val : Math.abs(val);
}

export function getDefaultParams(controls: ControlDef[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const c of controls) out[c.id] = c.defaultValue;
	return out;
}

/** Clamps cartridge slider values to finite, step-aligned control bounds before SQL interpolation. */
export function resolveParams(
	controls: ControlDef[],
	params: Record<string, number>,
): Record<string, number> {
	const out: Record<string, number> = {};
	for (const c of controls) {
		const raw = params[c.id];
		const finite =
			typeof raw === "number" && Number.isFinite(raw) ? raw : c.defaultValue;
		const clamped = clamp(finite, c.min, c.max);
		const decimals = stepDecimals(c.step);
		out[c.id] =
			decimals === 0 ? Math.round(clamped) : Number(clamped.toFixed(decimals));
	}
	return out;
}

export function formatMetricSuffix(
	col: TelemetryColumn | undefined,
	index: number,
	format: (value: number) => string,
): string {
	const raw = col?.[index];
	if (raw === undefined) return "";
	const num = Number(raw);
	return Number.isFinite(num) ? ` · ${format(num)}` : "";
}

/** Finds the global extremum within optional axis bounds and returns a padded slice window. */
export function findExtremeWindow(
	xArr: TelemetryColumn | undefined,
	metricArr: TelemetryColumn | undefined,
	rowCount: number,
	mode: MetricMode,
	padX: number,
	rangeFilter?: { minX?: number; maxX?: number },
): ExtremeWindowResult | null {
	if (!xArr || !metricArr || rowCount <= 0) return null;
	const { xMin, xMax } = getAxisBounds(xArr, rowCount);

	let bestIdx = -1;
	let bestScore = Number.NEGATIVE_INFINITY;
	let bestVal = 0;

	for (let i = 0; i < rowCount; i++) {
		const xv = Number(xArr[i]);
		const mv = Number(metricArr[i]);
		if (!Number.isFinite(xv) || !Number.isFinite(mv)) continue;
		if (rangeFilter?.minX !== undefined && xv < rangeFilter.minX) continue;
		if (rangeFilter?.maxX !== undefined && xv > rangeFilter.maxX) continue;

		const score = scoreMetric(mv, mode);
		if (score > bestScore) {
			bestScore = score;
			bestIdx = i;
			bestVal = mv;
		}
	}

	if (bestIdx < 0) return null;
	const peakX = Number(xArr[bestIdx]);
	return {
		peakIndex: bestIdx,
		peakValue: bestVal,
		startX: Math.max(xMin, peakX - padX),
		endX: Math.min(xMax, peakX + padX),
	};
}

/** Groups nearby flagged rows (`flag >= 1`) and sorts clusters by peak metric magnitude descending. */
export function findFlagClusters(
	xArr: TelemetryColumn | undefined,
	flagArr: TelemetryColumn | undefined,
	metricArr: TelemetryColumn | undefined,
	rowCount: number,
	mergeGapX: number,
	padX: number,
	metricMode: MetricMode = "max",
): FlagClusterResult[] {
	if (!xArr || !flagArr || rowCount <= 0) return [];
	const { xMin, xMax } = getAxisBounds(xArr, rowCount);

	const rawClusters: Array<{
		rawStartX: number;
		rawEndX: number;
		peakIndex: number;
		peakValue: number;
		peakScore: number;
		pointCount: number;
	}> = [];

	let active: (typeof rawClusters)[number] | null = null;

	for (let i = 0; i < rowCount; i++) {
		if (Number(flagArr[i]) < 1) continue;
		const xv = Number(xArr[i]);
		if (!Number.isFinite(xv)) continue;

		const mv = metricArr ? Number(metricArr[i]) : 1;
		const val = Number.isFinite(mv) ? mv : 0;
		const score = scoreMetric(val, metricMode);

		if (!active || xv - active.rawEndX > mergeGapX) {
			if (active) rawClusters.push(active);
			active = {
				rawStartX: xv,
				rawEndX: xv,
				peakIndex: i,
				peakValue: val,
				peakScore: score,
				pointCount: 1,
			};
		} else {
			active.rawEndX = xv;
			active.pointCount += 1;
			if (score > active.peakScore) {
				active.peakScore = score;
				active.peakIndex = i;
				active.peakValue = val;
			}
		}
	}

	if (active) rawClusters.push(active);

	return rawClusters
		.sort((a, b) => b.peakScore - a.peakScore || b.pointCount - a.pointCount)
		.map((c) => ({
			startX: Math.max(xMin, c.rawStartX - padX),
			endX: Math.min(xMax, c.rawEndX + padX),
			peakIndex: c.peakIndex,
			peakValue: c.peakValue,
			pointCount: c.pointCount,
		}));
}
