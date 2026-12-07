import {
	SEVERITY_ORDER,
	type AlertCategorySummary,
	type AlertReport,
	type ControlDef,
	type DomainConfig,
	type QueryResult,
	type SessionAnalysis,
	type TelemetryAlert,
	type TelemetryColumn,
	type XRangeFilter,
} from "../types/telemetry";
import {
	clamp,
	countFlaggedRows,
	formatAxisRange,
	getAxisBounds,
} from "../utils/slice";

type MetricMode = "max" | "min" | "maxAbs";

export interface ExtremeWindowResult {
	peakIndex: number;
	peakValue: number;
	startX: number;
	endX: number;
}

export interface FlagEpisode {
	rawStartX: number;
	rawEndX: number;
	startX: number;
	endX: number;
	peakIndex: number;
	peakValue: number;
	pointCount: number;
	indices: number[];
}

export interface ColumnStats {
	count: number;
	min: number;
	max: number;
	avg: number;
	first: number;
	last: number;
}

export interface SlopeWindowResult {
	peakIndex: number;
	slopePerX: number;
	deltaY: number;
	deltaX: number;
	startX: number;
	endX: number;
}

export type AlertCategoryDef = Omit<AlertCategorySummary, "id">;

const scoreMetric = (val: number, mode: MetricMode): number =>
	mode === "max" ? val : mode === "min" ? -val : Math.abs(val);

function clampBounds(
	xArr: TelemetryColumn,
	len: number,
	rangeFilter?: XRangeFilter,
): { boundMin: number; boundMax: number } {
	const { xMin, xMax } = getAxisBounds(xArr, len);
	return {
		boundMin: rangeFilter ? Math.max(xMin, rangeFilter.startVal) : xMin,
		boundMax: rangeFilter ? Math.min(xMax, rangeFilter.endVal) : xMax,
	};
}

function forEachAxisRow(
	xArr: TelemetryColumn | undefined,
	rowCount: number,
	rangeFilter: XRangeFilter | undefined,
	fn: (index: number, xv: number) => void,
): void {
	if (!xArr || rowCount <= 0) return;
	const len = Math.min(rowCount, xArr.length);
	for (let i = 0; i < len; i++) {
		const xv = Number(xArr[i]);
		if (!Number.isFinite(xv)) continue;
		if (rangeFilter && (xv < rangeFilter.startVal || xv > rangeFilter.endVal)) continue;
		fn(i, xv);
	}
}

function accumulateStats(
	col: TelemetryColumn | undefined,
	iterate: (visit: (index: number) => void) => void,
): ColumnStats | null {
	if (!col) return null;
	let count = 0;
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	let sum = 0;
	let first = Number.NaN;
	let last = Number.NaN;
	iterate((idx) => {
		const v = Number(col[idx]);
		if (!Number.isFinite(v)) return;
		if (count === 0) first = v;
		last = v;
		if (v < min) min = v;
		if (v > max) max = v;
		sum += v;
		count++;
	});
	return count === 0 ? null : { count, min, max, avg: sum / count, first, last };
}

function tallyDominantString(
	col: TelemetryColumn | undefined,
	iterate: (visit: (index: number) => void) => void,
): string | null {
	if (!col) return null;
	const counts = new Map<string, number>();
	let best: string | null = null;
	let bestCount = 0;
	iterate((idx) => {
		const raw = col[idx];
		if (raw === undefined || raw === null) return;
		const str = String(raw).trim();
		if (!str) return;
		const next = (counts.get(str) ?? 0) + 1;
		counts.set(str, next);
		if (next > bestCount) {
			bestCount = next;
			best = str;
		}
	});
	return best;
}

export function getDefaultParams(controls: ControlDef[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const c of controls) out[c.id] = c.defaultValue;
	return out;
}

/** Clamps slider values to finite step-precision bounds before SQL interpolation. */
export function resolveParams(
	controls: ControlDef[],
	params: Record<string, number>,
): Record<string, number> {
	const out: Record<string, number> = {};
	for (const c of controls) {
		const raw = params[c.id];
		const finite = typeof raw === "number" && Number.isFinite(raw) ? raw : c.defaultValue;
		const clamped = clamp(finite, c.min, c.max);
		const dot = String(c.step).indexOf(".");
		const decimals = dot === -1 ? 0 : String(c.step).length - dot - 1;
		out[c.id] = decimals === 0 ? Math.round(clamped) : Number(clamped.toFixed(decimals));
	}
	return out;
}

export function formatMetricSuffix(
	col: TelemetryColumn | undefined,
	index: number,
	format: (value: number) => string,
): string {
	const num = Number(col?.[index]);
	return Number.isFinite(num) ? ` · ${format(num)}` : "";
}

export function compactFacts(
	entries: ReadonlyArray<[string, string | null | undefined] | false | null | undefined>,
): Array<{ label: string; value: string }> {
	const out: Array<{ label: string; value: string }> = [];
	for (const entry of entries) {
		if (entry && entry[1]) out.push({ label: entry[0], value: entry[1] });
	}
	return out;
}

export function findExtremeWindow(
	xArr: TelemetryColumn | undefined,
	metricArr: TelemetryColumn | undefined,
	rowCount: number,
	mode: MetricMode,
	padX: number,
	rangeFilter?: { minX?: number; maxX?: number },
	sliceFilter?: XRangeFilter,
): ExtremeWindowResult | null {
	if (!xArr || !metricArr || rowCount <= 0) return null;
	const len = Math.min(rowCount, xArr.length, metricArr.length);
	let bestIdx = -1;
	let bestScore = Number.NEGATIVE_INFINITY;
	let bestVal = 0;

	forEachAxisRow(xArr, len, sliceFilter, (i, xv) => {
		if (rangeFilter?.minX !== undefined && xv < rangeFilter.minX) return;
		if (rangeFilter?.maxX !== undefined && xv > rangeFilter.maxX) return;
		const mv = Number(metricArr[i]);
		if (!Number.isFinite(mv)) return;
		const score = scoreMetric(mv, mode);
		if (score > bestScore) {
			bestScore = score;
			bestIdx = i;
			bestVal = mv;
		}
	});

	if (bestIdx < 0) return null;
	const peakX = Number(xArr[bestIdx]);
	const { boundMin, boundMax } = clampBounds(xArr, len, sliceFilter);
	return {
		peakIndex: bestIdx,
		peakValue: bestVal,
		startX: Math.max(boundMin, peakX - padX),
		endX: Math.min(boundMax, peakX + padX),
	};
}

/** Groups nearby matching rows into episodes, supporting axis slicing and unsorted SQL rows. */
export function collectConditionEpisodes(
	xArr: TelemetryColumn | undefined,
	predicate: (index: number) => boolean,
	metricArr: TelemetryColumn | undefined,
	rowCount: number,
	mergeGapX: number,
	padX: number,
	metricMode: MetricMode = "max",
	rangeFilter?: XRangeFilter,
): FlagEpisode[] {
	if (!xArr || rowCount <= 0) return [];
	const len = Math.min(rowCount, xArr.length);
	const matched: number[] = [];
	let prevX = Number.NEGATIVE_INFINITY;
	let sorted = true;

	forEachAxisRow(xArr, len, rangeFilter, (i, xv) => {
		if (!predicate(i)) return;
		if (xv < prevX) sorted = false;
		prevX = xv;
		matched.push(i);
	});
	if (matched.length === 0) return [];
	if (!sorted) matched.sort((a, b) => Number(xArr[a]) - Number(xArr[b]));

	const clusters: Array<{
		rawStartX: number;
		rawEndX: number;
		peakIndex: number;
		peakValue: number;
		peakScore: number;
		indices: number[];
	}> = [];
	let cur: (typeof clusters)[number] | null = null;

	for (const i of matched) {
		const xv = Number(xArr[i]);
		const mv = metricArr ? Number(metricArr[i]) : 1;
		const val = Number.isFinite(mv) ? mv : 0;
		const score = scoreMetric(val, metricMode);

		if (!cur || xv - cur.rawEndX > mergeGapX) {
			if (cur) clusters.push(cur);
			cur = { rawStartX: xv, rawEndX: xv, peakIndex: i, peakValue: val, peakScore: score, indices: [i] };
		} else {
			cur.rawEndX = xv;
			cur.indices.push(i);
			if (score > cur.peakScore) {
				cur.peakScore = score;
				cur.peakIndex = i;
				cur.peakValue = val;
			}
		}
	}
	if (cur) clusters.push(cur);

	const { boundMin, boundMax } = clampBounds(xArr, len, rangeFilter);
	return clusters
		.sort((a, b) => b.peakScore - a.peakScore || b.indices.length - a.indices.length)
		.map((c) => ({
			rawStartX: c.rawStartX,
			rawEndX: c.rawEndX,
			startX: Math.max(boundMin, c.rawStartX - padX),
			endX: Math.min(boundMax, c.rawEndX + padX),
			peakIndex: c.peakIndex,
			peakValue: c.peakValue,
			pointCount: c.indices.length,
			indices: c.indices,
		}));
}

export function collectFlagEpisodes(
	xArr: TelemetryColumn | undefined,
	flagArr: TelemetryColumn | undefined,
	metricArr: TelemetryColumn | undefined,
	rowCount: number,
	mergeGapX: number,
	padX: number,
	metricMode: MetricMode = "max",
	rangeFilter?: XRangeFilter,
): FlagEpisode[] {
	if (!flagArr || rowCount <= 0) return [];
	return collectConditionEpisodes(
		xArr,
		(i) => Number(flagArr[i]) >= 1,
		metricArr,
		Math.min(rowCount, flagArr.length),
		mergeGapX,
		padX,
		metricMode,
		rangeFilter,
	);
}

export const computeEpisodeStats = (
	col: TelemetryColumn | undefined,
	indices: number[],
): ColumnStats | null =>
	indices.length === 0 ? null : accumulateStats(col, (v) => { for (const idx of indices) v(idx); });

export const computeAxisRangeStats = (
	col: TelemetryColumn | undefined,
	xArr: TelemetryColumn | undefined,
	rowCount: number,
	rangeFilter?: XRangeFilter,
): ColumnStats | null =>
	!col || !xArr || rowCount <= 0
		? null
		: accumulateStats(col, (v) =>
				forEachAxisRow(xArr, Math.min(rowCount, col.length), rangeFilter, (i) => v(i)),
			);

export const countMatchingInEpisode = (
	indices: number[],
	predicate: (index: number) => boolean,
): number => {
	let n = 0;
	for (const idx of indices) if (predicate(idx)) n++;
	return n;
};

export function findPeakIndex(
	indices: number[],
	scoreFn: (index: number) => number,
	fallbackIndex: number,
): number {
	let bestIdx = fallbackIndex;
	let bestScore = Number.NEGATIVE_INFINITY;
	for (const idx of indices) {
		const s = scoreFn(idx);
		if (Number.isFinite(s) && s > bestScore) {
			bestScore = s;
			bestIdx = idx;
		}
	}
	return bestIdx;
}

export const getDominantStringValue = (
	col: TelemetryColumn | undefined,
	indices: number[],
): string | null =>
	indices.length === 0 ? null : tallyDominantString(col, (v) => { for (const idx of indices) v(idx); });

export const getDominantStringInRange = (
	col: TelemetryColumn | undefined,
	xArr: TelemetryColumn | undefined,
	rowCount: number,
	rangeFilter?: XRangeFilter,
): string | null =>
	!col || !xArr || rowCount <= 0
		? null
		: tallyDominantString(col, (v) =>
				forEachAxisRow(xArr, Math.min(rowCount, col.length), rangeFilter, (i) => v(i)),
			);

export function countAxisMatches(
	xArr: TelemetryColumn | undefined,
	rowCount: number,
	predicate: (index: number) => boolean,
	rangeFilter?: XRangeFilter,
): { matched: number; total: number } {
	let matched = 0;
	let total = 0;
	forEachAxisRow(xArr, rowCount, rangeFilter, (i) => {
		total++;
		if (predicate(i)) matched++;
	});
	return { matched, total };
}

export function integrateTrapezoid(
	xArr: TelemetryColumn | undefined,
	yArr: TelemetryColumn | undefined,
	rowCount: number,
	scaleFactor: number,
	rangeFilter?: XRangeFilter,
): number | null {
	if (!xArr || !yArr || rowCount <= 1) return null;
	let area = 0;
	let prevX = Number.NaN;
	let prevY = Number.NaN;
	let segments = 0;
	forEachAxisRow(xArr, Math.min(rowCount, xArr.length, yArr.length), rangeFilter, (i, xv) => {
		const yv = Number(yArr[i]);
		if (!Number.isFinite(yv)) return;
		if (Number.isFinite(prevX) && Number.isFinite(prevY) && xv >= prevX) {
			area += (prevY + yv) * 0.5 * (xv - prevX);
			segments++;
		}
		prevX = xv;
		prevY = yv;
	});
	return segments > 0 ? area * scaleFactor : null;
}

export function findMaxSlopeWindow(
	xArr: TelemetryColumn | undefined,
	yArr: TelemetryColumn | undefined,
	rowCount: number,
	windowSpanX: number,
	mode: MetricMode,
	padX: number,
	rangeFilter?: XRangeFilter,
): SlopeWindowResult | null {
	if (!xArr || !yArr || rowCount < 2) return null;
	const len = Math.min(rowCount, xArr.length, yArr.length);
	const indices: number[] = [];
	forEachAxisRow(xArr, len, rangeFilter, (i) => {
		if (Number.isFinite(Number(yArr[i]))) indices.push(i);
	});
	if (indices.length < 2) return null;

	const { boundMin, boundMax } = clampBounds(xArr, len, rangeFilter);
	let bestScore = Number.NEGATIVE_INFINITY;
	let best: SlopeWindowResult | null = null;
	let left = 0;

	for (let right = 1; right < indices.length; right++) {
		const rIdx = indices[right];
		const rx = Number(xArr[rIdx]);
		while (left + 1 < right && rx - Number(xArr[indices[left + 1]]) >= windowSpanX) left++;
		const lIdx = indices[left];
		const lx = Number(xArr[lIdx]);
		const dx = rx - lx;
		if (dx < windowSpanX * 0.5 || dx <= 1e-6) continue;
		const dy = Number(yArr[rIdx]) - Number(yArr[lIdx]);
		const slope = dy / dx;
		const score = scoreMetric(slope, mode);
		if (score > bestScore) {
			bestScore = score;
			best = {
				peakIndex: indices[Math.floor((left + right) / 2)],
				slopePerX: slope,
				deltaY: dy,
				deltaX: dx,
				startX: Math.max(boundMin, lx - padX),
				endX: Math.min(boundMax, rx + padX),
			};
		}
	}
	return best;
}

export function buildEpisodeAlert(
	ep: FlagEpisode,
	categoryDefs: Record<string, AlertCategoryDef>,
	fields: Omit<
		TelemetryAlert,
		| "categoryLabel"
		| "pointCount"
		| "startX"
		| "endX"
		| "focusStartX"
		| "focusEndX"
		| "peakIndex"
	> & { peakIndex?: number },
): TelemetryAlert {
	const { peakIndex = ep.peakIndex, ...rest } = fields;
	return {
		...rest,
		categoryLabel: categoryDefs[fields.categoryId].label,
		pointCount: ep.pointCount,
		startX: ep.rawStartX,
		endX: ep.rawEndX,
		focusStartX: ep.startX,
		focusEndX: ep.endX,
		peakIndex,
	};
}

export function assembleAlertReport(
	title: string,
	ruleSummary: string,
	categoryDefs: Record<string, AlertCategoryDef>,
	categoryOrder: string[],
	alerts: TelemetryAlert[],
): AlertReport {
	const present = new Set(alerts.map((a) => a.categoryId));
	const categories: AlertCategorySummary[] = [];
	for (const id of new Set([...categoryOrder, ...present])) {
		if (present.has(id) && categoryDefs[id]) categories.push({ id, ...categoryDefs[id] });
	}
	return {
		title,
		ruleSummary,
		totalFlaggedPoints: alerts.reduce((acc, a) => acc + a.pointCount, 0),
		categories,
		alerts: [...alerts].sort(
			(a, b) =>
				SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
				b.pointCount - a.pointCount ||
				a.startX - b.startX,
		),
	};
}

function buildFallbackAlertReport(
	cartridge: DomainConfig,
	result: QueryResult,
	rangeFilter?: XRangeFilter,
): AlertReport {
	const flagCol = cartridge.spatial.flagColumn;
	const flagLabel = cartridge.spatial.flagLabel ?? "alerts";
	const flagArr = flagCol ? result.columnData[flagCol] : undefined;
	const xArr = result.columnData[cartridge.xColumn];
	const title = `${cartridge.name} Alerts`;
	const totalFlagged = flagArr ? countFlaggedRows(flagArr, xArr, result.rowCount, rangeFilter) : 0;

	if (!flagCol || !flagArr || totalFlagged === 0) {
		return {
			title,
			ruleSummary: flagCol ? `${flagCol} = 1 (0 points flagged)` : "No alert flag column in active query.",
			totalFlaggedPoints: 0,
			categories: [],
			alerts: [],
		};
	}

	const catId = "flagged-event";
	const defs: Record<string, AlertCategoryDef> = {
		[catId]: {
			label: "Flagged Threshold Event",
			description: `Samples where SQL sets ${flagCol} = 1.`,
			severity: "warning",
		},
	};

	if (!xArr) {
		return assembleAlertReport(title, `${flagCol} = 1 (axis ${cartridge.xColumn} omitted)`, defs, [catId], [
			{
				id: "fallback-summary",
				categoryId: catId,
				categoryLabel: defs[catId].label,
				title: `${totalFlagged.toLocaleString()} Flagged ${flagLabel}`,
				severity: "warning",
				pointCount: totalFlagged,
				startX: Number.NaN,
				endX: Number.NaN,
				focusStartX: Number.NaN,
				focusEndX: Number.NaN,
				peakIndex: -1,
				metricBadge: `${totalFlagged.toLocaleString()} pts`,
				thresholdLabel: `${flagCol} = 1`,
				telemetryFacts: [{ label: "Samples", value: totalFlagged.toLocaleString() }],
				explanation: `Active query returned ${totalFlagged.toLocaleString()} rows with ${flagCol} = 1 without ${cartridge.xColumn}.`,
				cause: "Custom SQL omitted the axis or domain metric columns.",
				recommendation: `Include ${cartridge.xColumn} or reset SQL to localize events.`,
			},
		]);
	}

	const { xMin, xMax } = getAxisBounds(xArr, result.rowCount);
	const span = Math.max(xMax - xMin, 1);
	const episodes = collectFlagEpisodes(xArr, flagArr, undefined, result.rowCount, span * 0.015, span * 0.03, "max", rangeFilter);
	const alerts = episodes.map((ep, idx) => {
		const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, cartridge.xUnit);
		return buildEpisodeAlert(ep, defs, {
			id: `fallback-${idx}`,
			categoryId: catId,
			title: `Flagged Segment #${idx + 1}`,
			severity: "warning",
			metricBadge: `${ep.pointCount.toLocaleString()} pts`,
			thresholdLabel: `${flagCol} = 1`,
			telemetryFacts: compactFacts([["Range", rangeText], ["Samples", ep.pointCount.toLocaleString()]]),
			explanation: `${ep.pointCount.toLocaleString()} flagged ${flagLabel} (${flagCol} = 1) across ${rangeText}.`,
			cause: "Active SQL condition flagged these samples above threshold.",
			recommendation: "Focus this segment on the map and traces or restore default SQL columns.",
		});
	});
	return assembleAlertReport(title, `${flagCol} = 1`, defs, [catId], alerts);
}

export const analyzeCartridgeSession = (
	cartridge: DomainConfig,
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis =>
	cartridge.analyzeSession?.(result, params, rangeFilter) ?? { kpis: [], insights: [] };

export function analyzeCartridgeAlerts(
	cartridge: DomainConfig,
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): AlertReport {
	if (cartridge.analyzeAlerts) {
		const report = cartridge.analyzeAlerts(result, params, rangeFilter);
		if (report.totalFlaggedPoints > 0) return report;
		const flagCol = cartridge.spatial.flagColumn;
		if (
			flagCol &&
			countFlaggedRows(result.columnData[flagCol], result.columnData[cartridge.xColumn], result.rowCount, rangeFilter) > 0
		) {
			return buildFallbackAlertReport(cartridge, result, rangeFilter);
		}
		return report;
	}
	return buildFallbackAlertReport(cartridge, result, rangeFilter);
}
