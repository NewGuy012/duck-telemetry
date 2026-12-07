import type {
	AlertCategorySummary,
	AlertReport,
	ControlDef,
	DomainConfig,
	InsightSeverity,
	QueryResult,
	SessionAnalysis,
	TelemetryAlert,
	TelemetryColumn,
	XRangeFilter,
} from "../types/telemetry";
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

export interface ColumnEpisodeStats {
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
	sliceFilter?: XRangeFilter,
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
		if (sliceFilter && (xv < sliceFilter.startVal || xv > sliceFilter.endVal)) {
			continue;
		}

		const score = scoreMetric(mv, mode);
		if (score > bestScore) {
			bestScore = score;
			bestIdx = i;
			bestVal = mv;
		}
	}

	if (bestIdx < 0) return null;
	const peakX = Number(xArr[bestIdx]);
	const boundMin = sliceFilter ? Math.max(xMin, sliceFilter.startVal) : xMin;
	const boundMax = sliceFilter ? Math.min(xMax, sliceFilter.endVal) : xMax;
	return {
		peakIndex: bestIdx,
		peakValue: bestVal,
		startX: Math.max(boundMin, peakX - padX),
		endX: Math.min(boundMax, peakX + padX),
	};
}

export function formatAxisValue(v: number): string {
	return Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
}

export function formatAxisRange(startX: number, endX: number, unit: string): string {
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
			if (xv < rangeFilter.startVal || xv > rangeFilter.endVal) continue;
		}
		count++;
	}
	return count;
}

/**
 * Groups nearby rows matching `predicate` into episodes with exact sample indices,
 * supporting optional axis range slicing and out-of-order custom SQL results.
 */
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
	const { xMin, xMax } = getAxisBounds(xArr, len);

	const matchedIndices: number[] = [];
	let prevX = Number.NEGATIVE_INFINITY;
	let isSorted = true;

	for (let i = 0; i < len; i++) {
		if (!predicate(i)) continue;
		const xv = Number(xArr[i]);
		if (!Number.isFinite(xv)) continue;
		if (rangeFilter && (xv < rangeFilter.startVal || xv > rangeFilter.endVal)) {
			continue;
		}
		if (xv < prevX) isSorted = false;
		prevX = xv;
		matchedIndices.push(i);
	}

	if (matchedIndices.length === 0) return [];
	if (!isSorted) {
		matchedIndices.sort((a, b) => Number(xArr[a]) - Number(xArr[b]));
	}

	const rawClusters: Array<{
		rawStartX: number;
		rawEndX: number;
		peakIndex: number;
		peakValue: number;
		peakScore: number;
		indices: number[];
	}> = [];

	let active: (typeof rawClusters)[number] | null = null;

	for (const i of matchedIndices) {
		const xv = Number(xArr[i]);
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
				indices: [i],
			};
		} else {
			active.rawEndX = xv;
			active.indices.push(i);
			if (score > active.peakScore) {
				active.peakScore = score;
				active.peakIndex = i;
				active.peakValue = val;
			}
		}
	}

	if (active) rawClusters.push(active);

	const boundMin = rangeFilter ? Math.max(xMin, rangeFilter.startVal) : xMin;
	const boundMax = rangeFilter ? Math.min(xMax, rangeFilter.endVal) : xMax;

	return rawClusters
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

/**
 * Groups nearby flagged rows (`flag >= 1`) into episodes with exact sample indices,
 * supporting optional axis range slicing and out-of-order custom SQL results.
 */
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
	const len = Math.min(rowCount, flagArr.length);
	return collectConditionEpisodes(
		xArr,
		(i) => Number(flagArr[i]) >= 1,
		metricArr,
		len,
		mergeGapX,
		padX,
		metricMode,
		rangeFilter,
	);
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
	rangeFilter?: XRangeFilter,
): FlagClusterResult[] {
	return collectFlagEpisodes(
		xArr,
		flagArr,
		metricArr,
		rowCount,
		mergeGapX,
		padX,
		metricMode,
		rangeFilter,
	).map(({ startX, endX, peakIndex, peakValue, pointCount }) => ({
		startX,
		endX,
		peakIndex,
		peakValue,
		pointCount,
	}));
}

export function computeEpisodeStats(
	col: TelemetryColumn | undefined,
	indices: number[],
): ColumnEpisodeStats | null {
	if (!col || indices.length === 0) return null;
	let count = 0;
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	let sum = 0;
	let first = Number.NaN;
	let last = Number.NaN;

	for (const idx of indices) {
		const v = Number(col[idx]);
		if (!Number.isFinite(v)) continue;
		if (count === 0) first = v;
		last = v;
		if (v < min) min = v;
		if (v > max) max = v;
		sum += v;
		count++;
	}

	if (count === 0) return null;
	return { count, min, max, avg: sum / count, first, last };
}

export function countMatchingInEpisode(
	indices: number[],
	predicate: (index: number) => boolean,
): number {
	let count = 0;
	for (const idx of indices) {
		if (predicate(idx)) count++;
	}
	return count;
}

export function getDominantStringValue(
	col: TelemetryColumn | undefined,
	indices: number[],
): string | null {
	if (!col || indices.length === 0) return null;
	const counts = new Map<string, number>();
	let bestLabel: string | null = null;
	let bestCount = 0;
	for (const idx of indices) {
		const raw = col[idx];
		if (raw === undefined || raw === null) continue;
		const str = String(raw).trim();
		if (!str) continue;
		const next = (counts.get(str) ?? 0) + 1;
		counts.set(str, next);
		if (next > bestCount) {
			bestCount = next;
			bestLabel = str;
		}
	}
	return bestLabel;
}

const SEVERITY_ORDER: Record<InsightSeverity, number> = {
	critical: 0,
	warning: 1,
	info: 2,
};

export function assembleAlertReport(
	title: string,
	ruleSummary: string,
	categoryDefs: Record<string, AlertCategoryDef>,
	categoryOrder: string[],
	alerts: TelemetryAlert[],
): AlertReport {
	const totalFlaggedPoints = alerts.reduce((acc, a) => acc + a.pointCount, 0);
	const presentIds = new Set(alerts.map((a) => a.categoryId));

	const categories: AlertCategorySummary[] = [];
	for (const id of categoryOrder) {
		if (!presentIds.has(id)) continue;
		const def = categoryDefs[id];
		if (def) categories.push({ id, ...def });
	}
	for (const id of presentIds) {
		if (categoryOrder.includes(id)) continue;
		const def = categoryDefs[id];
		if (def) categories.push({ id, ...def });
	}

	const sortedAlerts = [...alerts].sort(
		(a, b) =>
			SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
			b.pointCount - a.pointCount ||
			a.startX - b.startX,
	);

	return {
		title,
		ruleSummary,
		totalFlaggedPoints,
		categories,
		alerts: sortedAlerts,
	};
}

export function buildFallbackAlertReport(
	cartridge: DomainConfig,
	result: QueryResult,
	rangeFilter?: XRangeFilter,
): AlertReport {
	const flagCol = cartridge.spatial.flagColumn;
	const flagLabel = cartridge.spatial.flagLabel ?? "alerts";
	const flagArr = flagCol ? result.columnData[flagCol] : undefined;
	const xArr = result.columnData[cartridge.xColumn];
	const title = `${cartridge.name} Alerts`;

	if (!flagCol || !flagArr) {
		return {
			title,
			ruleSummary: "No alert flag column returned by the active query.",
			totalFlaggedPoints: 0,
			categories: [],
			alerts: [],
		};
	}

	const totalFlagged = countFlaggedRows(flagArr, xArr, result.rowCount, rangeFilter);
	if (totalFlagged === 0) {
		return {
			title,
			ruleSummary: `Flag column ${flagCol} = 1 (0 points flagged in current view)`,
			totalFlaggedPoints: 0,
			categories: [],
			alerts: [],
		};
	}

	const catId = "flagged-event";
	const catDef: AlertCategoryDef = {
		label: "Flagged Threshold Event",
		description: `Samples where custom or cartridge SQL sets ${flagCol} = 1.`,
		severity: "warning",
	};

	if (!xArr) {
		return assembleAlertReport(
			title,
			`Flag column ${flagCol} = 1 (axis column ${cartridge.xColumn} omitted in custom query)`,
			{ [catId]: catDef },
			[catId],
			[
				{
					id: "fallback-summary",
					categoryId: catId,
					categoryLabel: catDef.label,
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
					telemetryFacts: [{ label: "Flagged Samples", value: totalFlagged.toLocaleString() }],
					explanation: `The active query returned ${totalFlagged.toLocaleString()} rows with ${flagCol} = 1, without the ${cartridge.xColumn} axis column needed to localize individual episodes.`,
					cause: "Custom SQL omitted the cartridge axis column or domain metric columns.",
					recommendation: `Include ${cartridge.xColumn} and domain metric columns in your SELECT list (or reset SQL) to inspect per-event range and root-cause telemetry.`,
				},
			],
		);
	}

	const { xMin, xMax } = getAxisBounds(xArr, result.rowCount);
	const span = Math.max(xMax - xMin, 1);
	const episodes = collectFlagEpisodes(
		xArr,
		flagArr,
		undefined,
		result.rowCount,
		span * 0.015,
		span * 0.03,
		"max",
		rangeFilter,
	);

	const alerts: TelemetryAlert[] = episodes.map((ep, idx) => ({
		id: `fallback-${idx}`,
		categoryId: catId,
		categoryLabel: catDef.label,
		title: `Flagged Segment #${idx + 1}`,
		severity: "warning",
		pointCount: ep.pointCount,
		startX: ep.rawStartX,
		endX: ep.rawEndX,
		focusStartX: ep.startX,
		focusEndX: ep.endX,
		peakIndex: ep.peakIndex,
		metricBadge: `${ep.pointCount.toLocaleString()} pts`,
		thresholdLabel: `${flagCol} = 1`,
		telemetryFacts: [
			{ label: "Range", value: formatAxisRange(ep.rawStartX, ep.rawEndX, cartridge.xUnit) },
			{ label: "Samples", value: ep.pointCount.toLocaleString() },
		],
		explanation: `Grouped ${ep.pointCount.toLocaleString()} contiguous or nearby ${flagLabel} (${flagCol} = 1) across ${formatAxisRange(ep.rawStartX, ep.rawEndX, cartridge.xUnit)}.`,
		cause: "Active SQL condition flagged these samples above the configured threshold.",
		recommendation: "Focus on this segment in the map and trace view or restore default SQL columns for deeper metric diagnosis.",
	}));

	return assembleAlertReport(title, `Flag column ${flagCol} = 1`, { [catId]: catDef }, [catId], alerts);
}

export function computeAxisRangeStats(
	col: TelemetryColumn | undefined,
	xArr: TelemetryColumn | undefined,
	rowCount: number,
	rangeFilter?: XRangeFilter,
): ColumnEpisodeStats | null {
	if (!col || !xArr || rowCount <= 0) return null;
	const len = Math.min(rowCount, col.length, xArr.length);
	let count = 0;
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	let sum = 0;
	let first = Number.NaN;
	let last = Number.NaN;

	for (let i = 0; i < len; i++) {
		const xv = Number(xArr[i]);
		if (!Number.isFinite(xv)) continue;
		if (rangeFilter && (xv < rangeFilter.startVal || xv > rangeFilter.endVal)) {
			continue;
		}
		const v = Number(col[i]);
		if (!Number.isFinite(v)) continue;
		if (count === 0) first = v;
		last = v;
		if (v < min) min = v;
		if (v > max) max = v;
		sum += v;
		count++;
	}

	return count === 0 ? null : { count, min, max, avg: sum / count, first, last };
}

export function countAxisMatches(
	xArr: TelemetryColumn | undefined,
	rowCount: number,
	predicate: (index: number) => boolean,
	rangeFilter?: XRangeFilter,
): { matched: number; total: number } {
	if (!xArr || rowCount <= 0) return { matched: 0, total: 0 };
	const len = Math.min(rowCount, xArr.length);
	let matched = 0;
	let total = 0;
	for (let i = 0; i < len; i++) {
		const xv = Number(xArr[i]);
		if (!Number.isFinite(xv)) continue;
		if (rangeFilter && (xv < rangeFilter.startVal || xv > rangeFilter.endVal)) {
			continue;
		}
		total++;
		if (predicate(i)) matched++;
	}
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
	const len = Math.min(rowCount, xArr.length, yArr.length);
	let area = 0;
	let prevX = Number.NaN;
	let prevY = Number.NaN;
	let segments = 0;

	for (let i = 0; i < len; i++) {
		const xv = Number(xArr[i]);
		const yv = Number(yArr[i]);
		if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
		if (rangeFilter && (xv < rangeFilter.startVal || xv > rangeFilter.endVal)) {
			continue;
		}
		if (Number.isFinite(prevX) && Number.isFinite(prevY) && xv >= prevX) {
			area += ((prevY + yv) * 0.5) * (xv - prevX);
			segments++;
		}
		prevX = xv;
		prevY = yv;
	}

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
	const { xMin, xMax } = getAxisBounds(xArr, len);

	const indices: number[] = [];
	for (let i = 0; i < len; i++) {
		const xv = Number(xArr[i]);
		const yv = Number(yArr[i]);
		if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
		if (rangeFilter && (xv < rangeFilter.startVal || xv > rangeFilter.endVal)) {
			continue;
		}
		indices.push(i);
	}
	if (indices.length < 2) return null;

	let bestScore = Number.NEGATIVE_INFINITY;
	let bestResult: SlopeWindowResult | null = null;
	let left = 0;

	for (let right = 1; right < indices.length; right++) {
		const rIdx = indices[right];
		const rx = Number(xArr[rIdx]);
		while (left + 1 < right && rx - Number(xArr[indices[left + 1]]) >= windowSpanX) {
			left++;
		}
		const lIdx = indices[left];
		const lx = Number(xArr[lIdx]);
		const dx = rx - lx;
		if (dx < windowSpanX * 0.5 || dx <= 1e-6) continue;

		const dy = Number(yArr[rIdx]) - Number(yArr[lIdx]);
		const slope = dy / dx;
		const score = scoreMetric(slope, mode);
		if (score > bestScore) {
			bestScore = score;
			const boundMin = rangeFilter ? Math.max(xMin, rangeFilter.startVal) : xMin;
			const boundMax = rangeFilter ? Math.min(xMax, rangeFilter.endVal) : xMax;
			const midIdx = indices[Math.floor((left + right) / 2)];
			bestResult = {
				peakIndex: midIdx,
				slopePerX: slope,
				deltaY: dy,
				deltaX: dx,
				startX: Math.max(boundMin, lx - padX),
				endX: Math.min(boundMax, rx + padX),
			};
		}
	}

	return bestResult;
}

export function analyzeCartridgeSession(
	cartridge: DomainConfig,
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	if (cartridge.analyzeSession) {
		return cartridge.analyzeSession(result, params, rangeFilter);
	}
	const insights = cartridge.analyzeResults?.(result, params) ?? [];
	return { kpis: [], insights };
}

export function analyzeCartridgeAlerts(
	cartridge: DomainConfig,
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): AlertReport {
	if (cartridge.analyzeAlerts) {
		const report = cartridge.analyzeAlerts(result, params, rangeFilter);
		if (report.totalFlaggedPoints > 0) return report;
		// Fall back if custom SQL still flags rows via flagColumn while cartridge metrics were removed.
		const flagCol = cartridge.spatial.flagColumn;
		const flagArr = flagCol ? result.columnData[flagCol] : undefined;
		const xArr = result.columnData[cartridge.xColumn];
		if (countFlaggedRows(flagArr, xArr, result.rowCount, rangeFilter) > 0) {
			return buildFallbackAlertReport(cartridge, result, rangeFilter);
		}
		return report;
	}
	return buildFallbackAlertReport(cartridge, result, rangeFilter);
}
