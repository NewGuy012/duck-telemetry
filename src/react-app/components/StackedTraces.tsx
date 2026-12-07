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
import { Activity, ChevronDown } from "lucide-react";
import * as echarts from "echarts/core";
import { LineChart, ScatterChart } from "echarts/charts";
import {
	AxisPointerComponent,
	DataZoomComponent,
	DatasetComponent,
	GridComponent,
	MarkLineComponent,
	TitleComponent,
	TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import type {
	FontSizePreset,
	QueryResult,
	ThemeMode,
	TraceDef,
} from "../types/telemetry";
import { SignalDropdown } from "./SignalDropdown";
import {
	TimeSliceBar,
	type ChartInteractionMode,
	type SliceWindow,
} from "./TimeSliceBar";

echarts.use([
	LineChart,
	ScatterChart,
	GridComponent,
	TooltipComponent,
	AxisPointerComponent,
	DataZoomComponent,
	DatasetComponent,
	MarkLineComponent,
	TitleComponent,
	CanvasRenderer,
]);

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
	isLoading?: boolean;
}

const GRID_LEFT_PX = 56;
const GRID_RIGHT_PX = 16;
const TOP_MARGIN_PX = 20;
const BOTTOM_MARGIN_PX = 36;
const GAP_PX = 22;
const MIN_TRACE_HEIGHT_PX = 48;

function findNearestIndex(
	xArr: ArrayLike<number | string>,
	targetX: number,
): number {
	const n = xArr.length;
	if (n === 0) return -1;
	let lo = 0;
	let hi = n - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (Number(xArr[mid]) < targetX) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	if (
		lo > 0 &&
		Math.abs(Number(xArr[lo - 1]) - targetX) <
			Math.abs(Number(xArr[lo]) - targetX)
	) {
		return lo - 1;
	}
	return lo;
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
			isLoading = false,
		},
		ref,
	) {
		const scrollWrapRef = useRef<HTMLDivElement | null>(null);
		const chartHostRef = useRef<HTMLDivElement | null>(null);
		const chartRef = useRef<echarts.ECharts | null>(null);
		const syncLineRef = useRef<HTMLDivElement | null>(null);
		const syncBadgeRef = useRef<HTMLDivElement | null>(null);
		const boxSelectRef = useRef<HTMLDivElement | null>(null);
		const boxDragRef = useRef<{
			startPx: number;
			currentPx: number;
			hostWidth: number;
		} | null>(null);

		const gridSpanRef = useRef<{ top: number; bottom: number }>({
			top: TOP_MARGIN_PX,
			bottom: 300,
		});
		const onHoverRef = useRef(onHoverIndex);
		const onChangeSliceRef = useRef(onChangeSlice);
		const queryRef = useRef(queryResult);
		const lastSyncedSliceRef = useRef<SliceWindow>(sliceWindow);

		const [wrapperHeight, setWrapperHeight] = useState(0);
		const [interactionMode, setInteractionMode] =
			useState<ChartInteractionMode>("zoom");

		useEffect(() => {
			onHoverRef.current = onHoverIndex;
		}, [onHoverIndex]);

		useEffect(() => {
			onChangeSliceRef.current = onChangeSlice;
		}, [onChangeSlice]);

		useEffect(() => {
			queryRef.current = queryResult;
		}, [queryResult]);

		const availableColumns = useMemo(() => {
			return queryResult ? new Set(queryResult.columns) : null;
		}, [queryResult]);

		const selectedSet = useMemo(
			() => new Set(selectedColumns),
			[selectedColumns],
		);

		const activeTraces = useMemo(() => {
			return traces.filter((t) => {
				if (!selectedSet.has(t.column)) return false;
				if (availableColumns && !availableColumns.has(t.column)) return false;
				return true;
			});
		}, [traces, selectedSet, availableColumns]);

		const xBounds = useMemo(() => {
			if (!queryResult || queryResult.rowCount === 0) {
				return { xMin: 0, xMax: 100 };
			}
			const xArr = queryResult.columnData[xColumn];
			if (!xArr || xArr.length === 0) return { xMin: 0, xMax: 100 };
			let min = Number.POSITIVE_INFINITY;
			let max = Number.NEGATIVE_INFINITY;
			for (let i = 0; i < queryResult.rowCount; i++) {
				const v = Number(xArr[i]);
				if (!Number.isFinite(v)) continue;
				if (v < min) min = v;
				if (v > max) max = v;
			}
			if (!Number.isFinite(min) || !Number.isFinite(max)) {
				return { xMin: 0, xMax: 100 };
			}
			return { xMin: min, xMax: Math.max(max, min + 1e-6) };
		}, [queryResult, xColumn]);

		const canvasHeight = useMemo(() => {
			const count = Math.max(1, activeTraces.length);
			const minRequired =
				TOP_MARGIN_PX +
				BOTTOM_MARGIN_PX +
				count * MIN_TRACE_HEIGHT_PX +
				Math.max(0, count - 1) * GAP_PX;
			return Math.max(wrapperHeight, minRequired);
		}, [wrapperHeight, activeTraces.length]);

		// Measure scroll wrapper height
		useEffect(() => {
			if (!isOpen) return;
			const wrap = scrollWrapRef.current;
			if (!wrap) return;
			const observer = new ResizeObserver((entries) => {
				for (const entry of entries) {
					setWrapperHeight(Math.floor(entry.contentRect.height));
				}
			});
			observer.observe(wrap);
			return () => observer.disconnect();
		}, [isOpen]);

		// Initialize single ECharts canvas instance once per xColumn/open lifecycle
		useEffect(() => {
			if (!isOpen) return;
			const host = chartHostRef.current;
			if (!host) return;

			const chart = echarts.init(host, undefined, { renderer: "canvas" });
			chartRef.current = chart;

			const handlePointer = (event: unknown) => {
				const current = queryRef.current;
				if (!current || current.rowCount === 0) return;

				const payload = event as {
					axesInfo?: Array<{ value?: number | string }>;
					dataIndex?: number;
				};

				const xVal = payload.axesInfo?.[0]?.value;
				if (xVal !== undefined && xVal !== null) {
					const xArr = current.columnData[xColumn];
					if (xArr && xArr.length > 0) {
						const idx = findNearestIndex(xArr, Number(xVal));
						onHoverRef.current(idx >= 0 ? idx : null);
						return;
					}
				}

				if (typeof payload.dataIndex === "number") {
					onHoverRef.current(payload.dataIndex);
				}
			};

			const handleGlobalOut = () => {
				onHoverRef.current(null);
			};

			const handleDataZoom = (event: unknown) => {
				const payload = event as {
					start?: number;
					end?: number;
					batch?: Array<{ start?: number; end?: number }>;
				};
				const item = payload.batch?.[0] ?? payload;
				const start = item.start;
				const end = item.end;
				if (
					typeof start !== "number" ||
					typeof end !== "number" ||
					!Number.isFinite(start) ||
					!Number.isFinite(end)
				) {
					return;
				}
				const prev = lastSyncedSliceRef.current;
				if (
					Math.abs(start - prev.startPct) < 0.05 &&
					Math.abs(end - prev.endPct) < 0.05
				) {
					return;
				}
				const clampedStart = Math.max(0, Math.min(99.5, start));
				const clampedEnd = Math.min(100, Math.max(clampedStart + 0.5, end));
				const next = { startPct: clampedStart, endPct: clampedEnd };
				lastSyncedSliceRef.current = next;
				onChangeSliceRef.current(next);
			};

			chart.on("updateAxisPointer", handlePointer);
			chart.on("globalout", handleGlobalOut);
			chart.on("datazoom", handleDataZoom);

			const observer = new ResizeObserver(() => {
				chart.resize();
			});
			observer.observe(host);

			return () => {
				observer.disconnect();
				chart.off("updateAxisPointer", handlePointer);
				chart.off("globalout", handleGlobalOut);
				chart.off("datazoom", handleDataZoom);
				chart.dispose();
				chartRef.current = null;
			};
		}, [xColumn, isOpen]);

		// Sync external sliceWindow changes into ECharts via dispatchAction
		useEffect(() => {
			if (!isOpen) return;
			const chart = chartRef.current;
			if (!chart) return;
			const prev = lastSyncedSliceRef.current;
			if (
				Math.abs(sliceWindow.startPct - prev.startPct) < 0.05 &&
				Math.abs(sliceWindow.endPct - prev.endPct) < 0.05
			) {
				return;
			}
			lastSyncedSliceRef.current = sliceWindow;
			chart.dispatchAction({
				type: "dataZoom",
				dataZoomIndex: 0,
				start: sliceWindow.startPct,
				end: sliceWindow.endPct,
			});
		}, [sliceWindow, isOpen]);

		// Imperative external hover crosshair when hovering SpatialCanvas
		useImperativeHandle(
			ref,
			() => ({
				setHoverIndex(index: number | null) {
					const line = syncLineRef.current;
					const badge = syncBadgeRef.current;
					const chart = chartRef.current;
					if (!line || !badge) return;

					if (
						index === null ||
						!chart ||
						!queryResult ||
						index < 0 ||
						index >= queryResult.rowCount
					) {
						line.style.opacity = "0";
						badge.style.opacity = "0";
						return;
					}

					const xVal = Number(queryResult.columnData[xColumn]?.[index]);
					if (!Number.isFinite(xVal)) {
						line.style.opacity = "0";
						badge.style.opacity = "0";
						return;
					}

					try {
						const pixelX = chart.convertToPixel({ xAxisIndex: 0 }, xVal);
						const hostW = chartHostRef.current?.clientWidth ?? 0;
						if (
							!Number.isFinite(pixelX) ||
							pixelX < GRID_LEFT_PX ||
							pixelX > hostW - GRID_RIGHT_PX
						) {
							line.style.opacity = "0";
							badge.style.opacity = "0";
							return;
						}
						const span = gridSpanRef.current;
						line.style.left = `${pixelX}px`;
						line.style.top = `${span.top}px`;
						line.style.height = `${Math.max(0, span.bottom - span.top)}px`;
						line.style.opacity = "1";

						badge.textContent = `${xVal.toFixed(1)} ${xUnit}`;
						badge.style.left = `${pixelX}px`;
						badge.style.top = `${Math.max(4, span.top - 20)}px`;
						badge.style.opacity = "1";
					} catch {
						line.style.opacity = "0";
						badge.style.opacity = "0";
					}
				},
			}),
			[queryResult, xColumn, xUnit],
		);

		// Update ECharts multi-grid option with pixel-exact spacing
		useEffect(() => {
			if (!isOpen) return;
			const chart = chartRef.current;
			if (!chart) return;

			if (syncLineRef.current) syncLineRef.current.style.opacity = "0";
			if (syncBadgeRef.current) syncBadgeRef.current.style.opacity = "0";

			if (
				!queryResult ||
				queryResult.rowCount === 0 ||
				!queryResult.columnData[xColumn] ||
				activeTraces.length === 0 ||
				canvasHeight <= 0
			) {
				chart.clear();
				return;
			}

			chart.resize();

			const count = activeTraces.length;
			const usableH = Math.max(
				count * 36,
				canvasHeight - TOP_MARGIN_PX - BOTTOM_MARGIN_PX - GAP_PX * (count - 1),
			);
			const eachH = usableH / count;

			gridSpanRef.current = {
				top: TOP_MARGIN_PX,
				bottom: TOP_MARGIN_PX + count * eachH + Math.max(0, count - 1) * GAP_PX,
			};

			const grids: Record<string, unknown>[] = [];
			const xAxes: Record<string, unknown>[] = [];
			const yAxes: Record<string, unknown>[] = [];
			const titles: Record<string, unknown>[] = [];
			const series: Record<string, unknown>[] = [];

			const isDark = theme === "dark";
			const fontScale =
				fontSize === "sm" ? 0.9 : fontSize === "lg" ? 1.12 : 1;
			const titleColor = isDark ? "#cbd5e1" : "#1e293b";
			const axisLineColor = isDark
				? "rgba(51,65,85,0.65)"
				: "rgba(148,163,184,0.75)";
			const axisTickColor = isDark
				? "rgba(71,85,105,0.65)"
				: "rgba(100,116,139,0.7)";
			const axisLabelColor = isDark ? "#94a3b8" : "#475569";
			const yLabelColor = isDark ? "#64748b" : "#475569";
			const splitLineColor = isDark
				? "rgba(30,41,59,0.55)"
				: "rgba(203,213,225,0.65)";

			const resolveTraceColor = (hex: string) =>
				!isDark && hex.toLowerCase() === "#cbd5e1" ? "#475569" : hex;

			for (let i = 0; i < count; i++) {
				const trace = activeTraces[i];
				const lineColor = resolveTraceColor(trace.color);
				const gridTop = TOP_MARGIN_PX + i * (eachH + GAP_PX);
				const titleTop = Math.max(2, gridTop - 16);
				const isLast = i === count - 1;

				grids.push({
					left: GRID_LEFT_PX,
					right: GRID_RIGHT_PX,
					top: Math.round(gridTop),
					height: Math.round(eachH),
				});

				titles.push({
					text: `{dot|●} {name|${trace.label}${trace.unit ? ` (${trace.unit})` : ""}}`,
					left: GRID_LEFT_PX,
					top: Math.round(titleTop),
					textStyle: {
						rich: {
							dot: {
								color: lineColor,
								fontSize: Math.round(8.5 * fontScale),
								padding: [0, 3, 0, 0],
							},
							name: {
								color: titleColor,
								fontSize: Math.round(10.5 * fontScale),
								fontWeight: 500,
								fontFamily: "ui-sans-serif, system-ui, sans-serif",
							},
						},
					},
				});

				xAxes.push({
					type: "value",
					gridIndex: i,
					min: "dataMin",
					max: "dataMax",
					axisLine: { lineStyle: { color: axisLineColor } },
					axisTick: {
						show: isLast,
						lineStyle: { color: axisTickColor },
					},
					axisLabel: {
						show: isLast,
						color: axisLabelColor,
						fontSize: Math.round(9.5 * fontScale),
						fontFamily: "ui-monospace, monospace",
						formatter: (v: number) => `${Math.round(v)}`,
					},
					splitLine: {
						show: true,
						lineStyle: { color: splitLineColor, width: 1 },
					},
					name: isLast ? `${xLabel} (${xUnit})` : undefined,
					nameLocation: "middle",
					nameGap: 18,
					nameTextStyle: {
						color: axisLabelColor,
						fontSize: Math.round(9.5 * fontScale),
						fontFamily: "ui-monospace, monospace",
					},
				});

				yAxes.push({
					type: "value",
					gridIndex: i,
					scale: true,
					min: trace.yMin,
					max: trace.yMax,
					splitNumber: eachH < 64 ? 2 : 3,
					axisLine: { show: false },
					axisTick: { show: false },
					axisLabel: {
						color: yLabelColor,
						fontSize: Math.round(9.5 * fontScale),
						fontFamily: "ui-monospace, monospace",
					},
					splitLine: {
						show: true,
						lineStyle: { color: splitLineColor, width: 1 },
					},
				});

				series.push({
					name: trace.label,
					type: "line",
					xAxisIndex: i,
					yAxisIndex: i,
					showSymbol: false,
					sampling: queryResult.rowCount > 5000 ? "lttb" : undefined,
					animation: false,
					lineStyle: {
						color: lineColor,
						width: 1.5,
					},
					itemStyle: {
						color: lineColor,
					},
					areaStyle: trace.areaFill
						? {
								color: lineColor,
								opacity: isDark ? 0.08 : 0.12,
							}
						: undefined,
					encode: {
						x: xColumn,
						y: trace.column,
					},
					markLine: trace.zeroLine
						? {
								silent: true,
								symbol: "none",
								lineStyle: {
									color: "rgba(148,163,184,0.35)",
									type: "dashed",
									width: 1,
								},
								label: { show: false },
								data: [{ yAxis: 0 }],
							}
						: undefined,
				});

				if (trace.flagColumn && queryResult.columnData[trace.flagColumn]) {
					const flags = queryResult.columnData[trace.flagColumn];
					const xData = queryResult.columnData[xColumn];
					const yData = queryResult.columnData[trace.column];
					if (flags && xData && yData) {
						const pts: Array<[number, number]> = [];
						const stride = Math.max(1, Math.floor(queryResult.rowCount / 1800));
						for (let r = 0; r < queryResult.rowCount; r += stride) {
							if (Number(flags[r]) >= 1) {
								const vx = Number(xData[r]);
								const vy = Number(yData[r]);
								if (Number.isFinite(vx) && Number.isFinite(vy)) {
									pts.push([vx, vy]);
								}
							}
						}
						if (pts.length > 0) {
							series.push({
								name: `${trace.label} Flag`,
								type: "scatter",
								xAxisIndex: i,
								yAxisIndex: i,
								symbolSize: 4,
								animation: false,
								silent: true,
								tooltip: { show: false },
								itemStyle: {
									color: trace.flagColor ?? "#f43f5e",
									opacity: 0.85,
								},
								data: pts,
							});
						}
					}
				}
			}

			const option: EChartsCoreOption = {
				animation: false,
				backgroundColor: "transparent",
				dataset: {
					source: queryResult.columnData,
				},
				grid: grids,
				title: titles,
				xAxis: xAxes,
				yAxis: yAxes,
				dataZoom: [
					{
						type: "inside",
						id: "x-inside-zoom",
						xAxisIndex: activeTraces.map((_, idx) => idx),
						filterMode: "filter",
						zoomOnMouseWheel: true,
						moveOnMouseMove: interactionMode === "pan",
						moveOnMouseWheel: false,
						preventDefaultMouseMove: interactionMode === "pan",
						throttle: 0,
						minSpan: 0.5,
						start: lastSyncedSliceRef.current.startPct,
						end: lastSyncedSliceRef.current.endPct,
					},
				],
				axisPointer: {
					link: [{ xAxisIndex: "all" }],
					lineStyle: {
						color: isDark
							? "rgba(226,232,240,0.45)"
							: "rgba(15,23,42,0.4)",
						width: 1,
						type: "dashed",
					},
				},
				tooltip: {
					trigger: "axis",
					axisPointer: { type: "line" },
					backgroundColor: isDark
						? "rgba(2, 6, 23, 0.94)"
						: "rgba(255, 255, 255, 0.96)",
					borderColor: isDark
						? "rgba(51, 65, 85, 0.85)"
						: "rgba(203, 213, 225, 0.95)",
					borderWidth: 1,
					padding: [8, 10],
					textStyle: {
						color: isDark ? "#e2e8f0" : "#0f172a",
						fontSize: Math.round(11 * fontScale),
						fontFamily: "ui-monospace, monospace",
					},
					formatter: (params: unknown) => {
						const list = Array.isArray(params)
							? (params as Array<{
									seriesName?: string;
									dataIndex?: number;
								}>)
							: [];
						if (list.length === 0) return "";
						const xVal =
							queryResult.columnData[xColumn]?.[list[0]?.dataIndex ?? 0];
						const xDisplay = Number.isFinite(Number(xVal))
							? `${Number(xVal).toFixed(1)} ${xUnit}`
							: "";
						const headerColor = isDark ? "#94a3b8" : "#64748b";
						const valColor = isDark ? "#f8fafc" : "#0f172a";
						const lines = [
							`<div style="color:${headerColor};margin-bottom:4px;font-size:10px;">${xLabel}: ${xDisplay}</div>`,
						];
						const seen = new Set<string>();
						for (const item of list) {
							const sName = item.seriesName ?? "";
							if (!sName || sName.endsWith(" Flag") || seen.has(sName)) continue;
							seen.add(sName);
							const traceDef = activeTraces.find((t) => t.label === sName);
							const rawVal = traceDef
								? queryResult.columnData[traceDef.column]?.[item.dataIndex ?? 0]
								: undefined;
							const num = Number(rawVal);
							const valText = Number.isFinite(num)
								? `${num.toFixed(2)}${traceDef?.unit ? ` ${traceDef.unit}` : ""}`
								: "—";
							const dotColor = traceDef
								? resolveTraceColor(traceDef.color)
								: "#cbd5e1";
							lines.push(
								`<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;">` +
									`<span style="display:inline-flex;align-items:center;gap:6px;">` +
									`<span style="width:6px;height:6px;border-radius:9999px;background:${dotColor};"></span>` +
									`${sName}</span>` +
									`<span style="color:${valColor};">${valText}</span></div>`,
							);
						}
						return lines.join("");
					},
				},
				series,
			};

			chart.setOption(option, { notMerge: true, lazyUpdate: false });
		}, [
			queryResult,
			activeTraces,
			xColumn,
			xLabel,
			xUnit,
			canvasHeight,
			interactionMode,
			theme,
			fontSize,
			isOpen,
		]);

		// Box-Zoom selection handlers on the chart surface
		const handleChartPointerDown = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				if (
					interactionMode !== "zoom" ||
					e.button !== 0 ||
					!queryResult ||
					queryResult.rowCount === 0 ||
					activeTraces.length === 0
				) {
					return;
				}
				const host = chartHostRef.current;
				if (!host) return;
				const rect = host.getBoundingClientRect();
				const px = e.clientX - rect.left;
				if (px < GRID_LEFT_PX || px > rect.width - GRID_RIGHT_PX) return;

				host.setPointerCapture(e.pointerId);
				boxDragRef.current = {
					startPx: px,
					currentPx: px,
					hostWidth: rect.width,
				};

				const box = boxSelectRef.current;
				if (box) {
					const span = gridSpanRef.current;
					box.style.top = `${span.top}px`;
					box.style.height = `${Math.max(0, span.bottom - span.top)}px`;
					box.style.left = `${px}px`;
					box.style.width = "0px";
					box.style.opacity = "1";
				}
			},
			[interactionMode, queryResult, activeTraces.length],
		);

		const handleChartPointerMove = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				const drag = boxDragRef.current;
				const host = chartHostRef.current;
				if (!drag || !host) return;
				const rect = host.getBoundingClientRect();
				const clampedPx = Math.max(
					GRID_LEFT_PX,
					Math.min(drag.hostWidth - GRID_RIGHT_PX, e.clientX - rect.left),
				);
				drag.currentPx = clampedPx;

				const box = boxSelectRef.current;
				if (box) {
					const left = Math.min(drag.startPx, clampedPx);
					const width = Math.abs(clampedPx - drag.startPx);
					box.style.left = `${left}px`;
					box.style.width = `${width}px`;
				}
			},
			[],
		);

		const handleChartPointerUp = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				const drag = boxDragRef.current;
				if (!drag) return;
				boxDragRef.current = null;

				const host = chartHostRef.current;
				if (host && host.hasPointerCapture(e.pointerId)) {
					host.releasePointerCapture(e.pointerId);
				}
				const box = boxSelectRef.current;
				if (box) {
					box.style.opacity = "0";
				}

				const width = Math.abs(drag.currentPx - drag.startPx);
				const chart = chartRef.current;
				if (width < 8 || !chart) return;

				try {
					const leftPx = Math.min(drag.startPx, drag.currentPx);
					const rightPx = Math.max(drag.startPx, drag.currentPx);
					const v1 = Number(chart.convertFromPixel({ xAxisIndex: 0 }, leftPx));
					const v2 = Number(chart.convertFromPixel({ xAxisIndex: 0 }, rightPx));
					if (!Number.isFinite(v1) || !Number.isFinite(v2)) return;

					const spanX = Math.max(xBounds.xMax - xBounds.xMin, 1e-6);
					const p1 = Math.max(
						0,
						Math.min(99.5, ((Math.min(v1, v2) - xBounds.xMin) / spanX) * 100),
					);
					const p2 = Math.min(
						100,
						Math.max(p1 + 0.5, ((Math.max(v1, v2) - xBounds.xMin) / spanX) * 100),
					);
					onChangeSlice({ startPct: p1, endPct: p2 });
				} catch {
					// Ignore conversion failure when chart axis isn't initialized
				}
			},
			[xBounds.xMin, xBounds.xMax, onChangeSlice],
		);

		return (
			<div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-800/90 bg-slate-900/45">
				{/* Condensed Section Header */}
				<div
					className={`shrink-0 bg-slate-900/60 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 ${
						isOpen ? "rounded-t-xl border-b border-slate-800/80" : "rounded-xl"
					}`}
				>
					<div className="flex items-center gap-2 min-w-0 flex-1 basis-40 overflow-hidden">
						<Activity
							className="h-3.5 w-3.5 shrink-0"
							style={{ color: accentColor }}
						/>
						<span
							className="text-[10px] font-semibold uppercase tracking-wider shrink-0"
							style={{ color: accentColor }}
						>
							Time Series
						</span>
						<h2
							id="traces-section-title"
							className="text-xs font-semibold text-slate-100 truncate"
						>
							Telemetry Channels
						</h2>
					</div>

					<div className="flex items-center gap-1.5 shrink-0">
						{isOpen && (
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
						)}

						<button
							type="button"
							onClick={onToggleOpen}
							aria-expanded={isOpen}
							aria-label={
								isOpen ? "Collapse time series view" : "Expand time series view"
							}
							className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-2 py-0.5 text-[10px] font-sans font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
						>
							<span>{isOpen ? "Hide" : "Show"}</span>
							<ChevronDown
								className={`h-3 w-3 transition-transform duration-150 ${
									isOpen ? "rotate-180" : ""
								}`}
							/>
						</button>
					</div>
				</div>

				{isOpen && (
					<>
						{/* Time Slice, Pan & Zoom Bar */}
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

				{/* Scrollable Charts Host */}
				<div
					ref={scrollWrapRef}
					className="relative flex-1 min-h-0 rounded-b-xl overflow-y-auto overflow-x-hidden bg-slate-950/40"
				>
					<div
						style={{ height: canvasHeight > 0 ? `${canvasHeight}px` : "100%" }}
						className="relative w-full"
					>
						<div
							ref={chartHostRef}
							onPointerDown={handleChartPointerDown}
							onPointerMove={handleChartPointerMove}
							onPointerUp={handleChartPointerUp}
							onPointerCancel={handleChartPointerUp}
							onDoubleClick={() => {
								boxDragRef.current = null;
								if (boxSelectRef.current) {
									boxSelectRef.current.style.opacity = "0";
								}
								onChangeSlice({ startPct: 0, endPct: 100 });
							}}
							className={`h-full w-full ${
								interactionMode === "pan"
									? "cursor-grab active:cursor-grabbing"
									: "cursor-crosshair"
							}`}
						/>

						{/* Drag Box-Zoom Selection Overlay */}
						<div
							ref={boxSelectRef}
							style={{
								opacity: 0,
								borderColor: accentColor,
								backgroundColor: `${accentColor}20`,
							}}
							className="pointer-events-none absolute border-x border-y transition-opacity duration-75"
						/>

						{/* Imperative external crosshair when hovering SpatialCanvas */}
						<div
							ref={syncLineRef}
							style={{ opacity: 0 }}
							className="pointer-events-none absolute w-px border-l border-dashed border-slate-200/70 transition-opacity duration-75"
						/>
						<div
							ref={syncBadgeRef}
							style={{ opacity: 0 }}
							className="pointer-events-none absolute -translate-x-1/2 rounded border border-slate-700 bg-slate-950/95 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-200 transition-opacity duration-75"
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
					</>
				)}
			</div>
		);
	},
);
