import type { TelemetryColumn } from "../types/telemetry";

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

/**
 * Computes minimum and maximum finite values of the horizontal axis column.
 */
export function getAxisBounds(
	xArr: TelemetryColumn | undefined,
	rowCount: number,
): { xMin: number; xMax: number } {
	if (!xArr || rowCount <= 0) return { xMin: 0, xMax: 100 };
	let xMin = Number.POSITIVE_INFINITY;
	let xMax = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < rowCount; i++) {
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

/**
 * Finds the global extremum (max, min, or maxAbs) within optional axis bounds
 * and returns a padded slice window centered around the event.
 */
export function findExtremeWindow(
	xArr: TelemetryColumn | undefined,
	metricArr: TelemetryColumn | undefined,
	rowCount: number,
	mode: "max" | "min" | "maxAbs",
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

		const score =
			mode === "max" ? mv : mode === "min" ? -mv : Math.abs(mv);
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

/**
 * Groups contiguous flagged rows (`flag >= 1`) separated by at most `mergeGapX`
 * and returns clusters sorted by peak metric magnitude descending.
 */
export function findFlagClusters(
	xArr: TelemetryColumn | undefined,
	flagArr: TelemetryColumn | undefined,
	metricArr: TelemetryColumn | undefined,
	rowCount: number,
	mergeGapX: number,
	padX: number,
	metricMode: "max" | "min" | "maxAbs" = "max",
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
		const score =
			metricMode === "max"
				? val
				: metricMode === "min"
					? -val
					: Math.abs(val);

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
