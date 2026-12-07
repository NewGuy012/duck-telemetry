import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
	type PointerEvent,
} from "react";
import { Activity } from "lucide-react";
import type {
	FontSizePreset,
	QueryResult,
	TelemetryColumn,
	ThemeMode,
	TraceDef,
} from "../types/telemetry";
import {
	clamp,
	clampSliceWindow,
	FULL_SLICE,
	getAxisBounds,
	rangeToSliceWindow,
	sliceWindowToRange,
	type SliceWindow,
} from "../utils/slice";
import { CollapsiblePanel } from "./CollapsiblePanel";
import { SignalDropdown } from "./SignalDropdown";
import { TimeSliceBar, type ChartInteractionMode } from "./TimeSliceBar";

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
	theme?: ThemeMode;
	fontSize?: FontSizePreset;
	isOpen: boolean;
	onToggleOpen: () => void;
	onChangeSlice: (next: SliceWindow) => void;
	onHoverIndex: (index: number | null) => void;
	isPlaying?: boolean;
	isLoading?: boolean;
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
const GRID_RIGHT_PX = 16;
const TOP_MARGIN_PX = 24;
const BOTTOM_MARGIN_PX = 40;
const GAP_PX = 26;
const MIN_TRACE_HEIGHT_PX = 68;

function lowerBound(arr: TelemetryColumn, target: number, n: number): number {
	let lo = 0;
	let hi = n - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (Number(arr[mid]) < target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

function findNearestIndex(arr: TelemetryColumn, target: number, n: number): number {
	if (n <= 0) return -1;
	const idx = lowerBound(arr, target, n);
	if (
		idx > 0 &&
		Math.abs(Number(arr[idx - 1]) - target) < Math.abs(Number(arr[idx]) - target)
	) {
		return idx - 1;
	}
	return idx;
}

function computeYRange(
	trace: TraceDef,
	yArr: TelemetryColumn,
	startIdx: number,
	endIdx: number,
): { yMin: number; yMax: number } {
	if (trace.yMin !== undefined && trace.yMax !== undefined) {
		return { yMin: trace.yMin, yMax: trace.yMax };
	}
	let lo = Number.POSITIVE_INFINITY;
	let hi = Number.NEGATIVE_INFINITY;
	for (let i = startIdx; i <= endIdx; i++) {
		const v = Number(yArr[i]);
		if (!Number.isFinite(v)) continue;
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { yMin: 0, yMax: 1 };
	if (lo === hi) {
		lo -= 0.5;
		hi += 0.5;
	} else {
		const pad = (hi - lo) * 0.08;
		lo -= pad;
		hi += pad;
	}
	return {
		yMin: trace.yMin ?? lo,
		yMax: trace.yMax ?? hi,
	};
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
			theme = "dark",
			fontSize = "md",
			isOpen,
			onToggleOpen,
			onChangeSlice,
			onHoverIndex,
			isPlaying = false,
			isLoading = false,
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
		const rafHoverRef = useRef<number | null>(null);
		const sliceRef = useRef<SliceWindow>(sliceWindow);
		const dragRef = useRef<{
			mode: ChartInteractionMode;
			startPx: number;
			currentPx: number;
			initSlice: SliceWindow;
		} | null>(null);

		const [size, setSize] = useState({ width: 0, height: 0 });
		const [interactionMode, setInteractionMode] =
			useState<ChartInteractionMode>("zoom");

		useEffect(() => {
			sliceRef.current = sliceWindow;
		}, [sliceWindow]);

		const availableColumns = useMemo(
			() => (queryResult ? new Set(queryResult.columns) : null),
			[queryResult],
		);

		const selectedSet = useMemo(() => new Set(selectedColumns), [selectedColumns]);

		const activeTraces = useMemo(
			() =>
				traces.filter(
					(t) =>
						selectedSet.has(t.column) &&
						(!availableColumns || availableColumns.has(t.column)),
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
			const minRequired =
				TOP_MARGIN_PX +
				BOTTOM_MARGIN_PX +
				count * MIN_TRACE_HEIGHT_PX +
				Math.max(0, count - 1) * GAP_PX;
			return size.height > 0 ? Math.max(size.height, minRequired) : 0;
		}, [size.height, activeTraces.length]);

		useEffect(() => {
			if (!isOpen) return;
			const wrap = scrollWrapRef.current;
			if (!wrap) return;
			const observer = new ResizeObserver((entries) => {
				for (const entry of entries) {
					const { width, height } = entry.contentRect;
					setSize({ width: Math.floor(width), height: Math.floor(height) });
				}
			});
			observer.observe(wrap);
			return () => observer.disconnect();
		}, [isOpen]);

		useEffect(
			() => () => {
				if (rafHoverRef.current !== null) {
					window.cancelAnimationFrame(rafHoverRef.current);
				}
			},
			[],
		);

		const updateTooltipDom = useCallback(
			(
				hoverIdx: number | null,
				pixelX: number,
				pointerY: number | null,
				layout: LayoutMetrics,
			) => {
				const tip = tooltipRef.current;
				if (!tip) return;
				if (
					hoverIdx === null ||
					!queryResult ||
					hoverIdx < 0 ||
					hoverIdx >= queryResult.rowCount ||
					pointerY === null
				) {
					tip.style.opacity = "0";
					return;
				}

				const xVal = Number(queryResult.columnData[xColumn]?.[hoverIdx]);
				const isDark = theme === "dark";
				const rows: HTMLElement[] = [];

				const hdr = document.createElement("div");
				hdr.className = "mb-1 text-[10px] font-mono text-slate-400";
				hdr.textContent = Number.isFinite(xVal)
					? `${xLabel}: ${xVal.toFixed(1)} ${xUnit}`
					: xLabel;
				rows.push(hdr);

				for (const panel of layout.panels) {
					const raw = queryResult.columnData[panel.trace.column]?.[hoverIdx];
					const num = Number(raw);
					const row = document.createElement("div");
					row.className = "flex items-center justify-between gap-3 text-[11px] font-mono";

					const left = document.createElement("span");
					left.className = "inline-flex items-center gap-1.5 text-slate-300";
					const dot = document.createElement("span");
					dot.className = "h-1.5 w-1.5 rounded-full shrink-0";
					dot.style.backgroundColor = panel.lineColor;
					const name = document.createElement("span");
					name.textContent = panel.trace.label;
					left.append(dot, name);

					const val = document.createElement("span");
					val.className = isDark ? "text-slate-50" : "text-slate-900";
					val.textContent = Number.isFinite(num)
						? `${num.toFixed(2)}${panel.trace.unit ? ` ${panel.trace.unit}` : ""}`
						: "—";
					row.append(left, val);
					rows.push(row);
				}

				tip.replaceChildren(...rows);
				const placeLeft = pixelX > layout.width * 0.62;
				tip.style.left = placeLeft ? "auto" : `${Math.round(pixelX + 12)}px`;
				tip.style.right = placeLeft
					? `${Math.round(layout.width - pixelX + 12)}px`
					: "auto";
				tip.style.top = `${clamp(Math.round(pointerY - 14), 8, Math.max(8, layout.height - 150))}px`;
				tip.style.opacity = "1";
			},
			[queryResult, xColumn, xLabel, xUnit, theme],
		);

		const renderOverlay = useCallback(
			(hoverIdx: number | null, pointerY: number | null = null) => {
				const overlay = overlayCanvasRef.current;
				const layout = layoutRef.current;
				if (!overlay || !layout) {
					if (tooltipRef.current) tooltipRef.current.style.opacity = "0";
					return;
				}
				const ctx = overlay.getContext("2d");
				if (!ctx) return;

				const dpr = Math.min(window.devicePixelRatio || 1, 2);
				ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
				ctx.clearRect(0, 0, layout.width, layout.height);

				if (
					hoverIdx === null ||
					!queryResult ||
					hoverIdx < 0 ||
					hoverIdx >= queryResult.rowCount ||
					layout.panels.length === 0
				) {
					updateTooltipDom(null, 0, null, layout);
					return;
				}

				const xVal = Number(queryResult.columnData[xColumn]?.[hoverIdx]);
				if (!Number.isFinite(xVal) || xVal < layout.xStart || xVal > layout.xEnd) {
					updateTooltipDom(null, 0, null, layout);
					return;
				}

				const xSpan = Math.max(layout.xEnd - layout.xStart, 1e-6);
				const px = layout.plotLeft + ((xVal - layout.xStart) / xSpan) * layout.plotWidth;
				const isDark = theme === "dark";
				const topY = layout.panels[0].top;
				const last = layout.panels[layout.panels.length - 1];
				const botY = last.top + last.height;

				ctx.save();
				ctx.strokeStyle = isDark
					? "rgba(226, 232, 240, 0.45)"
					: "rgba(15, 23, 42, 0.4)";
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
					const ySpan = Math.max(panel.yMax - panel.yMin, 1e-6);
					const py = clamp(
						panel.top + (1 - (yVal - panel.yMin) / ySpan) * panel.height,
						panel.top,
						panel.top + panel.height,
					);
					ctx.fillStyle = isDark ? "#020617" : "#ffffff";
					ctx.beginPath();
					ctx.arc(px, py, 4.5, 0, Math.PI * 2);
					ctx.fill();
					ctx.fillStyle = panel.lineColor;
					ctx.beginPath();
					ctx.arc(px, py, 3, 0, Math.PI * 2);
					ctx.fill();

					if (pointerY === null && layout.plotWidth > 180) {
						const valText = `${yVal.toFixed(2)}${panel.trace.unit ? ` ${panel.trace.unit}` : ""}`;
						ctx.font = "600 10px ui-monospace, monospace";
						const vw = ctx.measureText(valText).width + 10;
						const vx = layout.plotRight - vw - 4;
						const vy = panel.top + 4;
						ctx.fillStyle = isDark ? "rgba(2, 6, 23, 0.85)" : "rgba(255, 255, 255, 0.9)";
						ctx.strokeStyle = isDark ? "rgba(51, 65, 85, 0.85)" : "rgba(148, 163, 184, 0.85)";
						ctx.lineWidth = 1;
						ctx.beginPath();
						ctx.roundRect(vx, vy, vw, 15, 4);
						ctx.fill();
						ctx.stroke();
						ctx.fillStyle = isDark ? "#f8fafc" : "#0f172a";
						ctx.textAlign = "center";
						ctx.textBaseline = "middle";
						ctx.fillText(valText, vx + vw / 2, vy + 7.5);
					}
				}

				if (pointerY === null) {
					const badge = `${xVal.toFixed(1)} ${xUnit}`;
					ctx.font = "600 10px ui-monospace, monospace";
					const w = ctx.measureText(badge).width + 10;
					const bx = clamp(px - w / 2, layout.plotLeft, layout.plotRight - w);
					const by = Math.max(2, topY - 17);
					ctx.fillStyle = isDark ? "rgba(2, 6, 23, 0.94)" : "rgba(255, 255, 255, 0.96)";
					ctx.strokeStyle = isDark ? "#475569" : "#94a3b8";
					ctx.lineWidth = 1;
					ctx.beginPath();
					ctx.roundRect(bx, by, w, 15, 4);
					ctx.fill();
					ctx.stroke();
					ctx.fillStyle = isDark ? "#e2e8f0" : "#0f172a";
					ctx.textAlign = "center";
					ctx.textBaseline = "middle";
					ctx.fillText(badge, bx + w / 2, by + 7.5);
				}

				ctx.restore();
				updateTooltipDom(hoverIdx, px, pointerY, layout);
			},
			[queryResult, xColumn, xUnit, theme, updateTooltipDom],
		);

		useEffect(() => {
			if (!isOpen) return;
			const base = baseCanvasRef.current;
			const overlay = overlayCanvasRef.current;
			if (!base || !overlay || size.width <= 0 || canvasHeight <= 0) return;

			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			for (const c of [base, overlay]) {
				c.width = Math.floor(size.width * dpr);
				c.height = Math.floor(canvasHeight * dpr);
			}
			const ctx = base.getContext("2d");
			if (!ctx) return;

			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, size.width, canvasHeight);

			if (
				!queryResult ||
				queryResult.rowCount === 0 ||
				!queryResult.columnData[xColumn] ||
				activeTraces.length === 0
			) {
				layoutRef.current = null;
				renderOverlay(null);
				return;
			}

			const xArr = queryResult.columnData[xColumn];
			const n = queryResult.rowCount;
			const { startVal: xStart, endVal: xEnd } = sliceWindowToRange(
				sliceWindow,
				xBounds.xMin,
				xBounds.xMax,
			);
			const xSpan = Math.max(xEnd - xStart, 1e-6);
			const startIdx = Math.max(0, lowerBound(xArr, xStart, n) - 1);
			const endIdx = Math.min(n - 1, lowerBound(xArr, xEnd, n) + 1);

			const plotLeft = GRID_LEFT_PX;
			const plotRight = Math.max(plotLeft + 20, size.width - GRID_RIGHT_PX);
			const plotWidth = plotRight - plotLeft;
			const count = activeTraces.length;
			const usableH = Math.max(
				count * 36,
				canvasHeight - TOP_MARGIN_PX - BOTTOM_MARGIN_PX - GAP_PX * (count - 1),
			);
			const eachH = usableH / count;

			const isDark = theme === "dark";
			const fontScale = fontSize === "sm" ? 0.9 : fontSize === "lg" ? 1.12 : 1;
			const titleColor = isDark ? "#cbd5e1" : "#1e293b";
			const axisLineColor = isDark ? "rgba(51,65,85,0.65)" : "rgba(148,163,184,0.75)";
			const axisLabelColor = isDark ? "#94a3b8" : "#475569";
			const yLabelColor = isDark ? "#64748b" : "#475569";
			const splitLineColor = isDark ? "rgba(30,41,59,0.55)" : "rgba(203,213,225,0.65)";

			const panels: PanelMetrics[] = [];
			const xTicks = 5;

			for (let p = 0; p < count; p++) {
				const trace = activeTraces[p];
				const yArr = queryResult.columnData[trace.column];
				if (!yArr) continue;

				const lineColor =
					!isDark && trace.color.toLowerCase() === "#cbd5e1" ? "#475569" : trace.color;
				const top = Math.round(TOP_MARGIN_PX + p * (eachH + GAP_PX));
				const height = Math.round(eachH);
				const { yMin, yMax } = computeYRange(trace, yArr, startIdx, endIdx);
				const ySpan = Math.max(yMax - yMin, 1e-6);
				const toY = (v: number) => top + (1 - (v - yMin) / ySpan) * height;

				panels.push({ trace, lineColor, top, height, yMin, yMax });

				// Title dot + label
				const titleY = Math.max(9, top - 9);
				ctx.save();
				ctx.fillStyle = lineColor;
				ctx.beginPath();
				ctx.arc(plotLeft + 4, titleY, 3.2, 0, Math.PI * 2);
				ctx.fill();
				ctx.fillStyle = titleColor;
				ctx.font = `500 ${Math.round(10.5 * fontScale)}px ui-sans-serif, system-ui, sans-serif`;
				ctx.textAlign = "left";
				ctx.textBaseline = "middle";
				ctx.fillText(
					`${trace.label}${trace.unit ? ` (${trace.unit})` : ""}`,
					plotLeft + 12,
					titleY,
				);

				// Grid lines & Y ticks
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

				// Bottom axis baseline
				ctx.strokeStyle = axisLineColor;
				ctx.beginPath();
				ctx.moveTo(plotLeft, top + height + 0.5);
				ctx.lineTo(plotRight, top + height + 0.5);
				ctx.stroke();

				// Clip trace rendering cleanly inside panel plot rect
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

				// Pixel-column min/max envelope preserves every peak at 60fps for any row count
				const points: Array<[number, number]> = [];
				const visibleCount = endIdx - startIdx + 1;
				if (visibleCount <= plotWidth * 2) {
					for (let i = startIdx; i <= endIdx; i++) {
						const vx = Number(xArr[i]);
						const vy = Number(yArr[i]);
						if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
						points.push([plotLeft + ((vx - xStart) / xSpan) * plotWidth, toY(vy)]);
					}
				} else {
					const bucketCount = Math.max(1, Math.floor(plotWidth));
					for (let b = 0; b < bucketCount; b++) {
						const bStart = startIdx + Math.floor((b * visibleCount) / bucketCount);
						const bEnd = Math.min(
							endIdx,
							startIdx + Math.floor(((b + 1) * visibleCount) / bucketCount) - 1,
						);
						let minV = Number.POSITIVE_INFINITY;
						let maxV = Number.NEGATIVE_INFINITY;
						let minI = -1;
						let maxI = -1;
						for (let i = bStart; i <= bEnd; i++) {
							const vy = Number(yArr[i]);
							if (!Number.isFinite(vy)) continue;
							if (vy < minV) {
								minV = vy;
								minI = i;
							}
							if (vy > maxV) {
								maxV = vy;
								maxI = i;
							}
						}
						if (minI < 0) continue;
						const px = plotLeft + ((b + 0.5) / bucketCount) * plotWidth;
						if (minI === maxI) {
							points.push([px, toY(minV)]);
						} else if (minI < maxI) {
							points.push([px, toY(minV)], [px, toY(maxV)]);
						} else {
							points.push([px, toY(maxV)], [px, toY(minV)]);
						}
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
						ctx.globalAlpha = isDark ? 0.09 : 0.14;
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
					ctx.fillStyle = trace.flagColor ?? "#f43f5e";
					ctx.globalAlpha = 0.85;
					const step = Math.max(1, Math.floor(visibleCount / 1800));
					for (let i = startIdx; i <= endIdx; i += step) {
						if (Number(flags[i]) < 1) continue;
						const vx = Number(xArr[i]);
						const vy = Number(yArr[i]);
						if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
						ctx.beginPath();
						ctx.arc(
							plotLeft + ((vx - xStart) / xSpan) * plotWidth,
							toY(vy),
							2.25,
							0,
							Math.PI * 2,
						);
						ctx.fill();
					}
					ctx.globalAlpha = 1;
				}

				ctx.restore();
			}

			// Shared bottom X-axis labels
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
					const gx = plotLeft + frac * plotWidth;
					const val = xStart + frac * xSpan;
					ctx.fillText(`${Math.round(val)}`, gx, axisY + 5);
				}
				ctx.fillText(
					`${xLabel} (${xUnit})`,
					plotLeft + plotWidth / 2,
					axisY + 19,
				);
				ctx.restore();
			}

			layoutRef.current = {
				width: size.width,
				height: canvasHeight,
				plotLeft,
				plotRight,
				plotWidth,
				xStart,
				xEnd,
				panels,
			};
			renderOverlay(lastHoverIdxRef.current);
		}, [
			isOpen,
			size.width,
			canvasHeight,
			queryResult,
			activeTraces,
			xColumn,
			xLabel,
			xUnit,
			xBounds,
			sliceWindow,
			theme,
			fontSize,
			renderOverlay,
		]);

		// Wheel zoom centered at cursor X over the chart surface.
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
				const factor = e.deltaY < 0 ? 0.8 : 1.25;
				const nextSpan = clamp(prevSpan * factor, 0.5, 100);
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

		const handleChartPointerDown = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				const layout = layoutRef.current;
				if (e.button !== 0 || !layout || !queryResult || queryResult.rowCount === 0) {
					return;
				}
				const host = chartHostRef.current;
				if (!host) return;
				const rect = host.getBoundingClientRect();
				const px = e.clientX - rect.left;
				if (px < layout.plotLeft || px > layout.plotRight) return;

				host.setPointerCapture(e.pointerId);
				dragRef.current = {
					mode: interactionMode,
					startPx: px,
					currentPx: px,
					initSlice: sliceRef.current,
				};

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
			},
			[interactionMode, queryResult],
		);

		const handleChartPointerMove = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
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

				if (rafHoverRef.current !== null) {
					window.cancelAnimationFrame(rafHoverRef.current);
				}
				rafHoverRef.current = window.requestAnimationFrame(() => {
					rafHoverRef.current = null;
					const targetX =
						layout.xStart + ((px - layout.plotLeft) / Math.max(layout.plotWidth, 1)) * (layout.xEnd - layout.xStart);
					const idx = findNearestIndex(xArr, targetX, queryResult.rowCount);
					const nextIdx = idx >= 0 ? idx : null;
					lastHoverIdxRef.current = nextIdx;
					renderOverlay(nextIdx, py);
					onHoverIndex(nextIdx);
				});
			},
			[isPlaying, queryResult, xColumn, onChangeSlice, renderOverlay, onHoverIndex],
		);

		const handleChartPointerUp = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				const drag = dragRef.current;
				if (!drag) return;
				dragRef.current = null;

				const host = chartHostRef.current;
				if (host && host.hasPointerCapture(e.pointerId)) {
					host.releasePointerCapture(e.pointerId);
				}
				if (boxSelectRef.current) {
					boxSelectRef.current.style.opacity = "0";
				}

				const layout = layoutRef.current;
				if (drag.mode === "zoom" && layout && Math.abs(drag.currentPx - drag.startPx) >= 8) {
					const xSpan = layout.xEnd - layout.xStart;
					const v1 =
						layout.xStart + ((drag.startPx - layout.plotLeft) / layout.plotWidth) * xSpan;
					const v2 =
						layout.xStart + ((drag.currentPx - layout.plotLeft) / layout.plotWidth) * xSpan;
					const next = rangeToSliceWindow(v1, v2, xBounds.xMin, xBounds.xMax);
					onChangeSlice(clampSliceWindow(next.startPct, next.endPct));
				}
			},
			[xBounds.xMin, xBounds.xMax, onChangeSlice],
		);

		const handleChartPointerLeave = useCallback(() => {
			if (dragRef.current || isPlaying) return;
			if (rafHoverRef.current !== null) {
				window.cancelAnimationFrame(rafHoverRef.current);
				rafHoverRef.current = null;
			}
			lastHoverIdxRef.current = null;
			renderOverlay(null, null);
			onHoverIndex(null);
		}, [isPlaying, renderOverlay, onHoverIndex]);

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
							<span className="hidden lg:inline-flex rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-400">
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

				<div
					ref={scrollWrapRef}
					className="relative flex-1 min-h-0 rounded-b-xl overflow-y-auto overflow-x-hidden bg-slate-950/40"
				>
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
						className={`relative w-full select-none touch-none ${
							interactionMode === "pan"
								? "cursor-grab active:cursor-grabbing"
								: "cursor-crosshair"
						}`}
					>
						<canvas ref={baseCanvasRef} className="absolute inset-0 h-full w-full block" />
						<canvas
							ref={overlayCanvasRef}
							className="absolute inset-0 h-full w-full block pointer-events-none"
						/>
						<div
							ref={boxSelectRef}
							style={{
								opacity: 0,
								borderColor: accentColor,
								backgroundColor: `${accentColor}20`,
							}}
							className="pointer-events-none absolute border-x border-y transition-opacity duration-75"
						/>
						<div
							ref={tooltipRef}
							style={{ opacity: 0 }}
							className="pointer-events-none absolute z-20 rounded-lg border border-slate-700/90 bg-slate-950/95 px-2.5 py-2 shadow-xl backdrop-blur-xs transition-opacity duration-75"
						/>
					</div>

					{activeTraces.length === 0 && !isLoading && (
						<div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-slate-950/60">
							<span className="text-xs font-mono text-slate-400">
								No telemetry signals selected
							</span>
							<button
								type="button"
								onClick={onSelectDefaults}
								className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
							>
								Show Main Signals
							</button>
						</div>
					)}

					{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/40">
							<span className="rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-1.5 text-xs font-mono text-slate-400">
								{isLoading ? "Running DuckDB query..." : "No trace data"}
							</span>
						</div>
					)}
				</div>
			</CollapsiblePanel>
		);
	},
);
