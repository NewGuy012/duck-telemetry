import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
	type PointerEvent,
	type ReactNode,
} from "react";
import { Activity } from "./icons";
import type {
	FontSizePreset,
	QueryResult,
	RegimeConfig,
	TelemetryColumn,
	ThemeMode,
	TraceDef,
	TraceThresholdDef,
} from "../types/telemetry";
import {
	clamp,
	FULL_SLICE,
	getAxisBounds,
	rangeToSliceWindow,
	sliceWindowToRange,
	type SliceWindow,
} from "../utils/slice";
import { CollapsiblePanel } from "./CollapsiblePanel";
import { SignalDropdown } from "./SignalDropdown";
import { TimeSliceBar, type ChartInteractionMode } from "./TimeSliceBar";
import {
	drawCanvasPill,
	findNearestXIndex,
	isMonotonicAscending,
	lowerBoundX,
	resetCanvasCtx,
	sizeCanvasPair,
	useElementSize,
	useRafSchedule,
} from "./uiHelpers";

export interface StackedTracesHandle {
	setHoverIndex: (index: number | null) => void;
}

interface StackedTracesProps {
	traces: TraceDef[];
	selectedColumns: string[];
	onToggleColumn: (column: string) => void;
	onSelectDefaults: () => void;
	onSelectAll: () => void;
	xColumn: string;
	xLabel: string;
	xUnit: string;
	accentColor: string;
	queryResult: QueryResult | null;
	sliceWindow: SliceWindow;
	regime?: RegimeConfig;
	params?: Record<string, number>;
	theme?: ThemeMode;
	fontSize?: FontSizePreset;
	isOpen: boolean;
	onToggleOpen: () => void;
	onChangeSlice: (next: SliceWindow) => void;
	onHoverIndex: (index: number | null) => void;
	isPlaying?: boolean;
	isLoading?: boolean;
	footer?: ReactNode;
}

interface PanelMetrics {
	trace: TraceDef;
	lineColor: string;
	top: number;
	height: number;
	yMin: number;
	yMax: number;
}

interface LayoutMetrics {
	width: number;
	height: number;
	plotLeft: number;
	plotRight: number;
	plotWidth: number;
	xStart: number;
	xEnd: number;
	panels: PanelMetrics[];
}

const GRID_LEFT_PX = 56;
const GRID_RIGHT_PX = 14;
const TOP_MARGIN_PX = 28;
const BOTTOM_MARGIN_PX = 38;
const GAP_PX = 24;
const MIN_TRACE_HEIGHT_PX = 66;

function resolveThresholds(
	def: TraceThresholdDef | undefined,
	params: Record<string, number> | undefined,
): number[] {
	if (!def || !params) return [];
	const raw = params[def.paramId];
	if (typeof raw !== "number" || !Number.isFinite(raw)) return [];
	const val = def.negate ? -raw : raw;
	if (def.mode === "symmetricZero") return [val, -val];
	if (def.mode === "symmetricAround" && def.center !== undefined) {
		const d = Math.abs(val - def.center);
		return [def.center + d, def.center - d];
	}
	return [val];
}

function computeYRange(
	trace: TraceDef,
	yArr: TelemetryColumn,
	xArr: TelemetryColumn,
	xStart: number,
	xEnd: number,
	startIdx: number,
	endIdx: number,
	isSorted: boolean,
): { yMin: number; yMax: number } {
	if (trace.yMin !== undefined && trace.yMax !== undefined) {
		return { yMin: trace.yMin, yMax: trace.yMax };
	}
	let lo = Number.POSITIVE_INFINITY;
	let hi = Number.NEGATIVE_INFINITY;
	for (let i = startIdx; i <= endIdx; i++) {
		if (!isSorted) {
			const xv = Number(xArr[i]);
			if (!Number.isFinite(xv) || xv < xStart || xv > xEnd) continue;
		}
		const v = Number(yArr[i]);
		if (!Number.isFinite(v)) continue;
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { yMin: 0, yMax: 1 };
	const pad = lo === hi ? 0.5 : (hi - lo) * 0.08;
	return { yMin: trace.yMin ?? lo - pad, yMax: trace.yMax ?? hi + pad };
}

function makeEl(tag: "div" | "span", className: string, text?: string): HTMLElement {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function formatTick(v: number, span: number): string {
	if (span >= 40 || Math.abs(v) >= 100) return Math.round(v).toString();
	if (span >= 4) return v.toFixed(1);
	return v.toFixed(2);
}

export const StackedTraces = forwardRef<StackedTracesHandle, StackedTracesProps>(
	function StackedTraces(
		{
			traces,
			selectedColumns,
			onToggleColumn,
			onSelectDefaults,
			onSelectAll,
			xColumn,
			xLabel,
			xUnit,
			accentColor,
			queryResult,
			sliceWindow,
			regime,
			params,
			theme = "dark",
			fontSize = "md",
			isOpen,
			onToggleOpen,
			onChangeSlice,
			onHoverIndex,
			isPlaying = false,
			isLoading = false,
			footer,
		},
		ref,
	) {
		const scrollWrapRef = useRef<HTMLDivElement | null>(null);
		const chartHostRef = useRef<HTMLDivElement | null>(null);
		const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
		const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
		const tooltipRef = useRef<HTMLDivElement | null>(null);
		const boxSelectRef = useRef<HTMLDivElement | null>(null);
		const layoutRef = useRef<LayoutMetrics | null>(null);
		const lastHoverIdxRef = useRef<number | null>(null);
		const sliceRef = useRef<SliceWindow>(sliceWindow);
		const dragRef = useRef<{
			mode: ChartInteractionMode;
			startPx: number;
			currentPx: number;
			initSlice: SliceWindow;
		} | null>(null);
		const rafHover = useRafSchedule();

		const size = useElementSize(scrollWrapRef, isOpen);
		const [interactionMode, setInteractionMode] = useState<ChartInteractionMode>("zoom");

		useEffect(() => { sliceRef.current = sliceWindow; }, [sliceWindow]);

		const availableColumns = useMemo(
			() => (queryResult ? new Set(queryResult.columns) : null),
			[queryResult],
		);

		const isXSorted = useMemo(() => {
			const xArr = queryResult?.columnData[xColumn];
			return xArr && queryResult ? isMonotonicAscending(xArr, queryResult.rowCount) : true;
		}, [queryResult, xColumn]);

		const selectedSet = useMemo(() => new Set(selectedColumns), [selectedColumns]);
		const activeTraces = useMemo(
			() =>
				traces.filter(
					(t) => selectedSet.has(t.column) && (!availableColumns || availableColumns.has(t.column)),
				),
			[traces, selectedSet, availableColumns],
		);

		const xBounds = useMemo(
			() =>
				queryResult
					? getAxisBounds(queryResult.columnData[xColumn], queryResult.rowCount)
					: { xMin: 0, xMax: 100 },
			[queryResult, xColumn],
		);

		const canvasHeight = useMemo(() => {
			const count = Math.max(1, activeTraces.length);
			const minReq = TOP_MARGIN_PX + BOTTOM_MARGIN_PX + count * MIN_TRACE_HEIGHT_PX + Math.max(0, count - 1) * GAP_PX;
			return size.height > 0 ? Math.max(size.height, minReq) : 0;
		}, [size.height, activeTraces.length]);

		const updateTooltipDom = useCallback(
			(hoverIdx: number | null, pixelX: number, pointerY: number | null, layout: LayoutMetrics) => {
				const tip = tooltipRef.current;
				if (!tip) return;
				if (hoverIdx === null || !queryResult || hoverIdx < 0 || hoverIdx >= queryResult.rowCount || pointerY === null) {
					tip.style.opacity = "0";
					return;
				}
				const xVal = Number(queryResult.columnData[xColumn]?.[hoverIdx]);
				const phaseVal = regime ? queryResult.columnData[regime.column]?.[hoverIdx] : undefined;
				const valClass = theme === "dark" ? "text-slate-50" : "text-slate-900";
				const headerText = `${Number.isFinite(xVal) ? `${xLabel}: ${xVal.toFixed(1)} ${xUnit}` : xLabel}${phaseVal ? ` · ${String(phaseVal)}` : ""}`;
				const rows: HTMLElement[] = [makeEl("div", "mb-1 text-[10px] font-mono text-slate-400 uppercase tracking-wider", headerText)];

				for (const panel of layout.panels) {
					const num = Number(queryResult.columnData[panel.trace.column]?.[hoverIdx]);
					const row = makeEl("div", "flex items-center justify-between gap-3 text-[11px] font-mono");
					const left = makeEl("span", "inline-flex items-center gap-1.5 text-slate-300");
					const dot = makeEl("span", "h-1.5 w-1.5 rounded-full shrink-0");
					dot.style.backgroundColor = panel.lineColor;
					left.append(dot, makeEl("span", "", panel.trace.label));
					row.append(left, makeEl("span", valClass, Number.isFinite(num) ? `${num.toFixed(2)}${panel.trace.unit ? ` ${panel.trace.unit}` : ""}` : "—"));
					rows.push(row);
				}

				tip.replaceChildren(...rows);
				const placeLeft = pixelX > layout.width * 0.62;
				tip.style.left = placeLeft ? "auto" : `${Math.round(pixelX + 12)}px`;
				tip.style.right = placeLeft ? `${Math.round(layout.width - pixelX + 12)}px` : "auto";
				tip.style.top = `${clamp(Math.round(pointerY - 14), 8, Math.max(8, layout.height - 150))}px`;
				tip.style.opacity = "1";
			},
			[queryResult, xColumn, xLabel, xUnit, regime, theme],
		);

		const renderOverlay = useCallback(
			(hoverIdx: number | null, pointerY: number | null = null) => {
				const layout = layoutRef.current;
				if (!layout) {
					if (tooltipRef.current) tooltipRef.current.style.opacity = "0";
					return;
				}
				const ctx = resetCanvasCtx(overlayCanvasRef.current, layout.width, layout.height);
				if (!ctx) return;

				if (hoverIdx === null || !queryResult || hoverIdx < 0 || hoverIdx >= queryResult.rowCount || layout.panels.length === 0) {
					updateTooltipDom(null, 0, null, layout);
					return;
				}
				const xVal = Number(queryResult.columnData[xColumn]?.[hoverIdx]);
				if (!Number.isFinite(xVal) || xVal < layout.xStart || xVal > layout.xEnd) {
					updateTooltipDom(null, 0, null, layout);
					return;
				}

				const px = layout.plotLeft + ((xVal - layout.xStart) / Math.max(layout.xEnd - layout.xStart, 1e-6)) * layout.plotWidth;
				const isDark = theme === "dark";
				const topY = layout.panels[0].top;
				const last = layout.panels[layout.panels.length - 1];
				const botY = last.top + last.height;

				ctx.save();
				ctx.strokeStyle = isDark ? "rgba(241, 245, 249, 0.42)" : "rgba(9, 13, 20, 0.4)";
				ctx.lineWidth = 1;
				ctx.setLineDash([4, 3]);
				ctx.beginPath();
				ctx.moveTo(px, topY);
				ctx.lineTo(px, botY);
				ctx.stroke();
				ctx.setLineDash([]);

				for (const panel of layout.panels) {
					const yVal = Number(queryResult.columnData[panel.trace.column]?.[hoverIdx]);
					if (!Number.isFinite(yVal)) continue;
					const py = clamp(panel.top + (1 - (yVal - panel.yMin) / Math.max(panel.yMax - panel.yMin, 1e-6)) * panel.height, panel.top, panel.top + panel.height);
					ctx.fillStyle = isDark ? "#0b101b" : "#ffffff";
					ctx.beginPath();
					ctx.arc(px, py, 4, 0, Math.PI * 2);
					ctx.fill();
					ctx.fillStyle = panel.lineColor;
					ctx.beginPath();
					ctx.arc(px, py, 2.5, 0, Math.PI * 2);
					ctx.fill();

					if (pointerY === null && layout.plotWidth > 180) {
						drawCanvasPill(ctx, layout.plotRight - 4, panel.top + 3, `${yVal.toFixed(2)}${panel.trace.unit ? ` ${panel.trace.unit}` : ""}`, {
							fill: isDark ? "rgba(11, 16, 27, 0.9)" : "rgba(255, 255, 255, 0.92)",
							stroke: isDark ? "rgba(148, 163, 184, 0.3)" : "rgba(148, 163, 184, 0.85)",
							textColor: isDark ? "#ffffff" : "#090d14",
							align: "right",
						});
					}
				}

				if (pointerY === null) {
					drawCanvasPill(ctx, px, Math.max(2, topY - 18), `${xVal.toFixed(1)} ${xUnit}`, {
						fill: isDark ? "rgba(11, 16, 27, 0.95)" : "rgba(255, 255, 255, 0.96)",
						stroke: isDark ? "#64748b" : "#94a3b8",
						textColor: isDark ? "#ffffff" : "#090d14",
						align: "center",
						clampMinX: layout.plotLeft,
						clampMaxX: layout.plotRight,
					});
				}
				ctx.restore();
				updateTooltipDom(hoverIdx, px, pointerY, layout);
			},
			[queryResult, xColumn, xUnit, theme, updateTooltipDom],
		);

		const renderOverlayRef = useRef(renderOverlay);

		useEffect(() => {
			if (!isOpen) return;
			const base = baseCanvasRef.current;
			const overlay = overlayCanvasRef.current;
			if (!base || !overlay || size.width <= 0 || canvasHeight <= 0) return;

			const dpr = sizeCanvasPair(base, overlay, size.width, canvasHeight);
			const ctx = base.getContext("2d");
			if (!ctx) return;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, size.width, canvasHeight);

			if (!queryResult || queryResult.rowCount === 0 || !queryResult.columnData[xColumn] || activeTraces.length === 0) {
				layoutRef.current = null;
				renderOverlayRef.current(null);
				return;
			}

			const xArr = queryResult.columnData[xColumn];
			const n = queryResult.rowCount;
			const { startVal: xStart, endVal: xEnd } = sliceWindowToRange(sliceWindow, xBounds.xMin, xBounds.xMax);
			const xSpan = Math.max(xEnd - xStart, 1e-6);
			const startIdx = isXSorted ? Math.max(0, lowerBoundX(xArr, xStart, n) - 1) : 0;
			const endIdx = isXSorted ? Math.min(n - 1, lowerBoundX(xArr, xEnd, n) + 1) : n - 1;

			const plotLeft = GRID_LEFT_PX;
			const plotRight = Math.max(plotLeft + 20, size.width - GRID_RIGHT_PX);
			const plotWidth = plotRight - plotLeft;
			const count = activeTraces.length;
			const usableH = Math.max(count * 36, canvasHeight - TOP_MARGIN_PX - BOTTOM_MARGIN_PX - GAP_PX * (count - 1));
			const eachH = usableH / count;

			const isDark = theme === "dark";
			const fontScale = fontSize === "sm" ? 0.9 : fontSize === "lg" ? 1.12 : 1;
			const titleColor = isDark ? "#f1f5f9" : "#171e2b";
			const axisLineColor = isDark ? "rgba(148,163,184,0.28)" : "rgba(148,163,184,0.75)";
			const axisLabelColor = isDark ? "#a0b0c6" : "#475366";
			const yLabelColor = isDark ? "#8b9cb5" : "#475366";
			const splitLineColor = isDark ? "rgba(148,163,184,0.12)" : "rgba(203,213,225,0.65)";

			// Precompute contiguous regime bands inside visible range for sorted series.
			const regimeBands: Array<{ leftPx: number; widthPx: number; label: string; color: string }> = [];
			const regimeArr = regime && isXSorted ? queryResult.columnData[regime.column] : undefined;
			if (regime && regimeArr) {
				let runLabel = "";
				let runStartX = xStart;
				const flushBand = (endValX: number) => {
					if (!runLabel) return;
					const x0 = clamp(runStartX, xStart, xEnd);
					const x1 = clamp(endValX, xStart, xEnd);
					if (x1 <= x0) return;
					const lpx = plotLeft + ((x0 - xStart) / xSpan) * plotWidth;
					const wpx = ((x1 - x0) / xSpan) * plotWidth;
					regimeBands.push({ leftPx: lpx, widthPx: wpx, label: runLabel, color: regime.colors[runLabel] ?? "#64748b" });
				};
				const step = Math.max(1, Math.floor((endIdx - startIdx + 1) / Math.max(plotWidth, 200)));
				for (let i = startIdx; i <= endIdx; i += step) {
					const xv = Number(xArr[i]);
					if (!Number.isFinite(xv)) continue;
					const lbl = String(regimeArr[i] ?? "");
					if (lbl !== runLabel) {
						flushBand(xv);
						runLabel = lbl;
						runStartX = xv;
					}
				}
				flushBand(Number(xArr[endIdx]));
			}

			// Draw top regime header strip once across the top margin.
			if (regimeBands.length > 0) {
				ctx.save();
				ctx.font = `600 ${Math.round(8.5 * fontScale)}px ui-monospace, monospace`;
				ctx.textBaseline = "middle";
				ctx.textAlign = "center";
				for (const band of regimeBands) {
					ctx.fillStyle = band.color;
					ctx.globalAlpha = isDark ? 0.24 : 0.2;
					ctx.fillRect(band.leftPx, 3, Math.max(1, band.widthPx - 1), 11);
					if (band.widthPx >= 46) {
						ctx.globalAlpha = isDark ? 0.95 : 0.9;
						ctx.fillStyle = isDark ? "#f4f7fb" : "#090d14";
						ctx.fillText(band.label.toUpperCase(), band.leftPx + band.widthPx / 2, 8.5, band.widthPx - 6);
					}
				}
				ctx.restore();
			}

			const panels: PanelMetrics[] = [];
			const xTicks = 5;

			for (let p = 0; p < count; p++) {
				const trace = activeTraces[p];
				const yArr = queryResult.columnData[trace.column];
				if (!yArr) continue;

				const lineColor = !isDark && (trace.color.toLowerCase() === "#cbd5e1" || trace.color.toLowerCase() === "#e2e8f0") ? "#334155" : trace.color;
				const top = Math.round(TOP_MARGIN_PX + p * (eachH + GAP_PX));
				const height = Math.round(eachH);
				const { yMin, yMax } = computeYRange(trace, yArr, xArr, xStart, xEnd, startIdx, endIdx, isXSorted);
				const ySpan = Math.max(yMax - yMin, 1e-6);
				const toY = (v: number) => top + (1 - (v - yMin) / ySpan) * height;
				panels.push({ trace, lineColor, top, height, yMin, yMax });

				// Trace label
				const titleY = Math.max(19, top - 8);
				ctx.save();
				ctx.fillStyle = lineColor;
				ctx.fillRect(plotLeft, titleY - 3, 6, 6);
				ctx.fillStyle = titleColor;
				ctx.font = `600 ${Math.round(10 * fontScale)}px ui-sans-serif, system-ui, sans-serif`;
				ctx.textAlign = "left";
				ctx.textBaseline = "middle";
				ctx.fillText(`${trace.label.toUpperCase()}${trace.unit ? ` (${trace.unit})` : ""}`, plotLeft + 10, titleY);

				// Regime background bands inside panel
				for (const band of regimeBands) {
					ctx.fillStyle = band.color;
					ctx.globalAlpha = isDark ? 0.065 : 0.08;
					ctx.fillRect(band.leftPx, top, band.widthPx, height);
				}
				ctx.globalAlpha = 1;

				// Grid & Y ticks
				const yTicks = height < 64 ? 2 : 3;
				ctx.strokeStyle = splitLineColor;
				ctx.lineWidth = 1;
				ctx.fillStyle = yLabelColor;
				ctx.font = `${Math.round(9.5 * fontScale)}px ui-monospace, monospace`;
				ctx.textAlign = "right";
				ctx.beginPath();
				for (let t = 0; t <= yTicks; t++) {
					const frac = t / yTicks;
					const gy = Math.round(top + (1 - frac) * height) + 0.5;
					ctx.moveTo(plotLeft, gy);
					ctx.lineTo(plotRight, gy);
					ctx.fillText(formatTick(yMin + frac * ySpan, ySpan), plotLeft - 6, gy);
				}
				for (let t = 1; t < xTicks; t++) {
					const gx = Math.round(plotLeft + (t / xTicks) * plotWidth) + 0.5;
					ctx.moveTo(gx, top);
					ctx.lineTo(gx, top + height);
				}
				ctx.stroke();

				ctx.strokeStyle = axisLineColor;
				ctx.beginPath();
				ctx.moveTo(plotLeft, top + height + 0.5);
				ctx.lineTo(plotRight, top + height + 0.5);
				ctx.stroke();

				// Clipped plot region
				ctx.beginPath();
				ctx.rect(plotLeft, top, plotWidth, height);
				ctx.clip();

				if (trace.zeroLine && yMin < 0 && yMax > 0) {
					const zy = Math.round(toY(0)) + 0.5;
					ctx.strokeStyle = "rgba(148,163,184,0.35)";
					ctx.setLineDash([4, 3]);
					ctx.beginPath();
					ctx.moveTo(plotLeft, zy);
					ctx.lineTo(plotRight, zy);
					ctx.stroke();
					ctx.setLineDash([]);
				}

				// Live slider threshold guide lines
				const threshVals = resolveThresholds(trace.threshold, params);
				if (threshVals.length > 0) {
					const tColor = trace.threshold?.color ?? "#f59e0b";
					ctx.strokeStyle = tColor;
					ctx.fillStyle = tColor;
					ctx.lineWidth = 1;
					ctx.globalAlpha = 0.72;
					ctx.setLineDash([5, 4]);
					for (const tv of threshVals) {
						if (tv < yMin || tv > yMax) continue;
						const ty = Math.round(toY(tv)) + 0.5;
						ctx.beginPath();
						ctx.moveTo(plotLeft, ty);
						ctx.lineTo(plotRight, ty);
						ctx.stroke();
						ctx.setLineDash([]);
						ctx.font = "600 9px ui-monospace, monospace";
						ctx.textAlign = "right";
						ctx.textBaseline = "bottom";
						ctx.fillText(`LIM ${formatTick(tv, ySpan)}${trace.unit ? ` ${trace.unit}` : ""}`, plotRight - 4, ty - 2);
						ctx.setLineDash([5, 4]);
					}
					ctx.setLineDash([]);
					ctx.globalAlpha = 1;
				}

				// Pixel-column min/max envelope decimation
				const points: Array<[number, number]> = [];
				const visibleCount = endIdx - startIdx + 1;
				if (!isXSorted || visibleCount <= plotWidth * 2) {
					const step = !isXSorted && visibleCount > 12000 ? Math.ceil(visibleCount / 8000) : 1;
					for (let i = startIdx; i <= endIdx; i += step) {
						const vx = Number(xArr[i]);
						const vy = Number(yArr[i]);
						if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
						if (!isXSorted && (vx < xStart || vx > xEnd)) continue;
						points.push([plotLeft + ((vx - xStart) / xSpan) * plotWidth, toY(vy)]);
					}
				} else {
					const bucketCount = Math.max(1, Math.floor(plotWidth));
					for (let b = 0; b < bucketCount; b++) {
						const bStart = startIdx + Math.floor((b * visibleCount) / bucketCount);
						const bEnd = Math.min(endIdx, startIdx + Math.floor(((b + 1) * visibleCount) / bucketCount) - 1);
						let minV = Number.POSITIVE_INFINITY;
						let maxV = Number.NEGATIVE_INFINITY;
						let minI = -1;
						let maxI = -1;
						for (let i = bStart; i <= bEnd; i++) {
							const vy = Number(yArr[i]);
							if (!Number.isFinite(vy)) continue;
							if (vy < minV) { minV = vy; minI = i; }
							if (vy > maxV) { maxV = vy; maxI = i; }
						}
						if (minI < 0) continue;
						const px = plotLeft + ((b + 0.5) / bucketCount) * plotWidth;
						if (minI === maxI) points.push([px, toY(minV)]);
						else if (minI < maxI) points.push([px, toY(minV)], [px, toY(maxV)]);
						else points.push([px, toY(maxV)], [px, toY(minV)]);
					}
				}

				if (points.length > 0) {
					if (trace.areaFill) {
						ctx.beginPath();
						ctx.moveTo(points[0][0], top + height);
						for (const [px, py] of points) ctx.lineTo(px, py);
						ctx.lineTo(points[points.length - 1][0], top + height);
						ctx.closePath();
						ctx.fillStyle = lineColor;
						ctx.globalAlpha = isDark ? 0.08 : 0.13;
						ctx.fill();
						ctx.globalAlpha = 1;
					}
					ctx.beginPath();
					ctx.moveTo(points[0][0], points[0][1]);
					for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
					ctx.strokeStyle = lineColor;
					ctx.lineWidth = 1.5;
					ctx.stroke();
				}

				if (trace.flagColumn && queryResult.columnData[trace.flagColumn]) {
					const flags = queryResult.columnData[trace.flagColumn];
					ctx.fillStyle = trace.flagColor ?? "#ef4444";
					ctx.globalAlpha = 0.85;
					const step = Math.max(1, Math.floor(visibleCount / 1800));
					for (let i = startIdx; i <= endIdx; i += step) {
						if (Number(flags[i]) < 1) continue;
						const vx = Number(xArr[i]);
						const vy = Number(yArr[i]);
						if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
						ctx.beginPath();
						ctx.arc(plotLeft + ((vx - xStart) / xSpan) * plotWidth, toY(vy), 2.1, 0, Math.PI * 2);
						ctx.fill();
					}
					ctx.globalAlpha = 1;
				}
				ctx.restore();
			}

			if (panels.length > 0) {
				const last = panels[panels.length - 1];
				const axisY = last.top + last.height;
				ctx.save();
				ctx.fillStyle = axisLabelColor;
				ctx.font = `${Math.round(9.5 * fontScale)}px ui-monospace, monospace`;
				ctx.textAlign = "center";
				ctx.textBaseline = "top";
				for (let t = 0; t <= xTicks; t++) {
					const frac = t / xTicks;
					ctx.fillText(`${Math.round(xStart + frac * xSpan)}`, plotLeft + frac * plotWidth, axisY + 5);
				}
				ctx.fillText(`${xLabel.toUpperCase()} (${xUnit})`, plotLeft + plotWidth / 2, axisY + 19);
				ctx.restore();
			}

			layoutRef.current = { width: size.width, height: canvasHeight, plotLeft, plotRight, plotWidth, xStart, xEnd, panels };
			renderOverlayRef.current(lastHoverIdxRef.current);
		}, [isOpen, size.width, canvasHeight, queryResult, activeTraces, xColumn, xLabel, xUnit, xBounds, isXSorted, sliceWindow, regime, params, theme, fontSize]);

		useEffect(() => {
			renderOverlayRef.current = renderOverlay;
			renderOverlay(lastHoverIdxRef.current);
		}, [renderOverlay]);

		useEffect(() => {
			if (!isOpen) return;
			const host = chartHostRef.current;
			if (!host) return;
			const handleWheel = (e: WheelEvent) => {
				const layout = layoutRef.current;
				if (!layout || Math.abs(e.deltaY) < 0.5) return;
				const prev = sliceRef.current;
				if (e.deltaY > 0 && prev.startPct <= 0.01 && prev.endPct >= 99.99) return;
				e.preventDefault();
				const rect = host.getBoundingClientRect();
				const px = clamp(e.clientX - rect.left, layout.plotLeft, layout.plotRight);
				const ratio = (px - layout.plotLeft) / Math.max(layout.plotWidth, 1);
				const prevSpan = prev.endPct - prev.startPct;
				const nextSpan = clamp(prevSpan * (e.deltaY < 0 ? 0.8 : 1.25), 0.5, 100);
				const anchor = prev.startPct + ratio * prevSpan;
				const nextStart = clamp(anchor - ratio * nextSpan, 0, 100 - nextSpan);
				onChangeSlice({ startPct: nextStart, endPct: nextStart + nextSpan });
			};
			host.addEventListener("wheel", handleWheel, { passive: false });
			return () => host.removeEventListener("wheel", handleWheel);
		}, [isOpen, onChangeSlice]);

		useImperativeHandle(
			ref,
			() => ({
				setHoverIndex(index: number | null) {
					if (index === lastHoverIdxRef.current) return;
					lastHoverIdxRef.current = index;
					renderOverlay(index, null);
				},
			}),
			[renderOverlay],
		);

		const handleChartPointerDown = useCallback((e: PointerEvent<HTMLDivElement>) => {
			const layout = layoutRef.current;
			const host = chartHostRef.current;
			if (e.button !== 0 || !layout || !host || !queryResult || queryResult.rowCount === 0) return;
			const px = e.clientX - host.getBoundingClientRect().left;
			if (px < layout.plotLeft || px > layout.plotRight) return;
			host.setPointerCapture(e.pointerId);
			dragRef.current = { mode: interactionMode, startPx: px, currentPx: px, initSlice: sliceRef.current };
			if (interactionMode === "zoom" && boxSelectRef.current && layout.panels.length > 0) {
				const top = layout.panels[0].top;
				const last = layout.panels[layout.panels.length - 1];
				const box = boxSelectRef.current;
				box.style.top = `${top}px`;
				box.style.height = `${Math.max(0, last.top + last.height - top)}px`;
				box.style.left = `${px}px`;
				box.style.width = "0px";
				box.style.opacity = "1";
			}
		}, [interactionMode, queryResult]);

		const handleChartPointerMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
			const host = chartHostRef.current;
			const layout = layoutRef.current;
			if (!host || !layout) return;
			const rect = host.getBoundingClientRect();
			const px = e.clientX - rect.left;
			const py = e.clientY - rect.top;

			const drag = dragRef.current;
			if (drag) {
				const clampedPx = clamp(px, layout.plotLeft, layout.plotRight);
				drag.currentPx = clampedPx;
				if (drag.mode === "zoom" && boxSelectRef.current) {
					boxSelectRef.current.style.left = `${Math.min(drag.startPx, clampedPx)}px`;
					boxSelectRef.current.style.width = `${Math.abs(clampedPx - drag.startPx)}px`;
				} else if (drag.mode === "pan") {
					const span = drag.initSlice.endPct - drag.initSlice.startPct;
					const deltaPct = ((drag.startPx - clampedPx) / Math.max(layout.plotWidth, 1)) * span;
					const nextStart = clamp(drag.initSlice.startPct + deltaPct, 0, 100 - span);
					onChangeSlice({ startPct: nextStart, endPct: nextStart + span });
				}
				return;
			}

			if (isPlaying || px < layout.plotLeft || px > layout.plotRight || !queryResult) return;
			const xArr = queryResult.columnData[xColumn];
			if (!xArr || queryResult.rowCount === 0) return;

			rafHover.schedule(() => {
				const targetX = layout.xStart + ((px - layout.plotLeft) / Math.max(layout.plotWidth, 1)) * (layout.xEnd - layout.xStart);
				const idx = findNearestXIndex(xArr, targetX, queryResult.rowCount, isXSorted);
				const nextIdx = idx >= 0 ? idx : null;
				lastHoverIdxRef.current = nextIdx;
				renderOverlay(nextIdx, py);
				onHoverIndex(nextIdx);
			});
		}, [isPlaying, queryResult, xColumn, isXSorted, rafHover, onChangeSlice, renderOverlay, onHoverIndex]);

		const handleChartPointerUp = useCallback((e: PointerEvent<HTMLDivElement>) => {
			const drag = dragRef.current;
			if (!drag) return;
			dragRef.current = null;
			const host = chartHostRef.current;
			if (host && host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
			if (boxSelectRef.current) boxSelectRef.current.style.opacity = "0";
			const layout = layoutRef.current;
			if (drag.mode === "zoom" && layout && Math.abs(drag.currentPx - drag.startPx) >= 8) {
				const xSpan = layout.xEnd - layout.xStart;
				const v1 = layout.xStart + ((drag.startPx - layout.plotLeft) / layout.plotWidth) * xSpan;
				const v2 = layout.xStart + ((drag.currentPx - layout.plotLeft) / layout.plotWidth) * xSpan;
				onChangeSlice(rangeToSliceWindow(v1, v2, xBounds.xMin, xBounds.xMax));
			}
		}, [xBounds.xMin, xBounds.xMax, onChangeSlice]);

		const handleChartPointerLeave = useCallback(() => {
			if (dragRef.current || isPlaying) return;
			rafHover.cancel();
			lastHoverIdxRef.current = null;
			renderOverlay(null, null);
			onHoverIndex(null);
		}, [isPlaying, rafHover, renderOverlay, onHoverIndex]);

		return (
			<CollapsiblePanel
				titleId="traces-section-title"
				eyebrow="Time Series"
				title="Telemetry Channels"
				icon={Activity}
				accentColor={accentColor}
				isOpen={isOpen}
				onToggleOpen={onToggleOpen}
				toggleLabel="time series view"
				overflowVisible
				actions={
					isOpen && (
						<>
							<span className="hidden lg:inline-flex rounded-xs border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-400">
								{queryResult ? `${queryResult.rowCount.toLocaleString()} pts` : "—"}
							</span>
							<SignalDropdown
								traces={traces}
								selectedColumns={selectedColumns}
								availableColumns={availableColumns}
								accentColor={accentColor}
								onToggleColumn={onToggleColumn}
								onSelectDefaults={onSelectDefaults}
								onSelectAll={onSelectAll}
							/>
						</>
					)
				}
			>
				<TimeSliceBar
					xLabel={xLabel}
					xUnit={xUnit}
					xMin={xBounds.xMin}
					xMax={xBounds.xMax}
					sliceWindow={sliceWindow}
					interactionMode={interactionMode}
					accentColor={accentColor}
					disabled={!queryResult || queryResult.rowCount === 0}
					onChangeSlice={onChangeSlice}
					onChangeMode={setInteractionMode}
				/>

				<div ref={scrollWrapRef} className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-slate-950/60">
					<div
						ref={chartHostRef}
						onPointerDown={handleChartPointerDown}
						onPointerMove={handleChartPointerMove}
						onPointerUp={handleChartPointerUp}
						onPointerCancel={handleChartPointerUp}
						onPointerLeave={handleChartPointerLeave}
						onDoubleClick={() => {
							dragRef.current = null;
							if (boxSelectRef.current) boxSelectRef.current.style.opacity = "0";
							onChangeSlice(FULL_SLICE);
						}}
						style={{ height: canvasHeight > 0 ? `${canvasHeight}px` : "100%" }}
						className={`relative w-full select-none touch-none ${interactionMode === "pan" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"}`}
					>
						<canvas ref={baseCanvasRef} className="absolute inset-0 h-full w-full block" />
						<canvas ref={overlayCanvasRef} className="absolute inset-0 h-full w-full block pointer-events-none" />
						<div
							ref={boxSelectRef}
							style={{ opacity: 0, borderColor: accentColor, backgroundColor: `${accentColor}20` }}
							className="pointer-events-none absolute border-x border-y transition-opacity duration-75"
						/>
						<div
							ref={tooltipRef}
							style={{ opacity: 0 }}
							className="pointer-events-none absolute z-20 rounded-xs border border-slate-700 bg-slate-950/95 px-2.5 py-2 shadow-xl backdrop-blur-xs transition-opacity duration-75"
						/>
					</div>

					{activeTraces.length === 0 && !isLoading && (
						<div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-slate-950/60">
							<span className="text-xs font-mono uppercase tracking-wider text-slate-400">No telemetry signals selected</span>
							<button type="button" onClick={onSelectDefaults} className="rounded-xs border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-mono uppercase tracking-wider text-slate-200 hover:bg-slate-800 cursor-pointer">
								Show Main Signals
							</button>
						</div>
					)}

					{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/50">
							<span className="rounded-xs border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-mono uppercase tracking-wider text-slate-400">
								{isLoading ? "Executing DuckDB SQL..." : "No trace data"}
							</span>
						</div>
					)}
				</div>
				{footer}
			</CollapsiblePanel>
		);
	},
);
