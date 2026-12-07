import { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts/core";
import { LineChart, ScatterChart } from "echarts/charts";
import {
	AxisPointerComponent,
	DatasetComponent,
	GridComponent,
	MarkLineComponent,
	TitleComponent,
	TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import type { QueryResult, TraceDef } from "../types/telemetry";

echarts.use([
	LineChart,
	ScatterChart,
	GridComponent,
	TooltipComponent,
	AxisPointerComponent,
	DatasetComponent,
	MarkLineComponent,
	TitleComponent,
	CanvasRenderer,
]);

interface StackedTracesProps {
	traces: TraceDef[];
	xColumn: string;
	xLabel: string;
	xUnit: string;
	queryResult: QueryResult | null;
	onHoverIndex: (index: number | null) => void;
	isLoading?: boolean;
}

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

export function StackedTraces({
	traces,
	xColumn,
	xLabel,
	xUnit,
	queryResult,
	onHoverIndex,
	isLoading = false,
}: StackedTracesProps) {
	const chartHostRef = useRef<HTMLDivElement | null>(null);
	const chartRef = useRef<echarts.ECharts | null>(null);
	const onHoverRef = useRef(onHoverIndex);
	const queryRef = useRef(queryResult);

	useEffect(() => {
		onHoverRef.current = onHoverIndex;
	}, [onHoverIndex]);

	useEffect(() => {
		queryRef.current = queryResult;
	}, [queryResult]);

	// Initialize single ECharts canvas instance once
	useEffect(() => {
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

		chart.on("updateAxisPointer", handlePointer);
		chart.on("globalout", handleGlobalOut);

		const observer = new ResizeObserver(() => {
			chart.resize();
		});
		observer.observe(host);

		return () => {
			observer.disconnect();
			chart.off("updateAxisPointer", handlePointer);
			chart.off("globalout", handleGlobalOut);
			chart.dispose();
			chartRef.current = null;
		};
	}, [xColumn]);

	// Filter only traces whose columns exist in current query result (graceful on custom SQL)
	const activeTraces = useMemo(() => {
		if (!queryResult) return traces;
		const cols = new Set(queryResult.columns);
		const matching = traces.filter((t) => cols.has(t.column));
		return matching.length > 0 ? matching : traces;
	}, [traces, queryResult]);

	// Update ECharts multi-grid option whenever data or traces change
	useEffect(() => {
		const chart = chartRef.current;
		if (!chart) return;

		if (
			!queryResult ||
			queryResult.rowCount === 0 ||
			!queryResult.columnData[xColumn]
		) {
			chart.clear();
			return;
		}

		const count = activeTraces.length;
		const topPadPct = 5;
		const bottomPadPct = 7;
		const gapPct = 4.2;
		const usablePct = 100 - topPadPct - bottomPadPct - gapPct * (count - 1);
		const eachHeightPct = usablePct / count;

		const grids: Record<string, unknown>[] = [];
		const xAxes: Record<string, unknown>[] = [];
		const yAxes: Record<string, unknown>[] = [];
		const titles: Record<string, unknown>[] = [];
		const series: Record<string, unknown>[] = [];

		for (let i = 0; i < count; i++) {
			const trace = activeTraces[i];
			const topPct = topPadPct + i * (eachHeightPct + gapPct);
			const isLast = i === count - 1;

			grids.push({
				left: 56,
				right: 18,
				top: `${topPct.toFixed(2)}%`,
				height: `${eachHeightPct.toFixed(2)}%`,
			});

			titles.push({
				text: `${trace.label}${trace.unit ? ` (${trace.unit})` : ""}`,
				left: 56,
				top: `${Math.max(0.5, topPct - 3.0).toFixed(2)}%`,
				textStyle: {
					color: "#94a3b8",
					fontSize: 11,
					fontWeight: 500,
					fontFamily: "ui-sans-serif, system-ui, sans-serif",
				},
			});

			xAxes.push({
				type: "value",
				gridIndex: i,
				min: "dataMin",
				max: "dataMax",
				axisLine: { lineStyle: { color: "rgba(51,65,85,0.6)" } },
				axisTick: { show: isLast, lineStyle: { color: "rgba(71,85,105,0.6)" } },
				axisLabel: {
					show: isLast,
					color: "#64748b",
					fontSize: 10,
					fontFamily: "ui-monospace, monospace",
					formatter: (v: number) => `${Math.round(v)}`,
				},
				splitLine: {
					show: true,
					lineStyle: { color: "rgba(30,41,59,0.55)", width: 1 },
				},
				name: isLast ? `${xLabel} (${xUnit})` : undefined,
				nameLocation: "middle",
				nameGap: 20,
				nameTextStyle: {
					color: "#64748b",
					fontSize: 10,
					fontFamily: "ui-monospace, monospace",
				},
			});

			yAxes.push({
				type: "value",
				gridIndex: i,
				min: trace.yMin ?? "dataMin",
				max: trace.yMax ?? "dataMax",
				splitNumber: 3,
				axisLine: { show: false },
				axisTick: { show: false },
				axisLabel: {
					color: "#64748b",
					fontSize: 10,
					fontFamily: "ui-monospace, monospace",
				},
				splitLine: {
					show: true,
					lineStyle: { color: "rgba(30,41,59,0.55)", width: 1 },
				},
			});

			series.push({
				name: trace.label,
				type: "line",
				xAxisIndex: i,
				yAxisIndex: i,
				showSymbol: false,
				sampling: queryResult.rowCount > 4500 ? "lttb" : undefined,
				animation: false,
				lineStyle: {
					color: trace.color,
					width: 1.5,
				},
				itemStyle: {
					color: trace.color,
				},
				areaStyle: trace.areaFill
					? {
							color: trace.color,
							opacity: 0.08,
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

			// Optional slim anomaly/braking highlight dots on flagged rows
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
			axisPointer: {
				link: [{ xAxisIndex: "all" }],
				lineStyle: {
					color: "rgba(226,232,240,0.45)",
					width: 1,
					type: "dashed",
				},
			},
			tooltip: {
				trigger: "axis",
				axisPointer: { type: "line" },
				backgroundColor: "rgba(2, 6, 23, 0.94)",
				borderColor: "rgba(51, 65, 85, 0.85)",
				borderWidth: 1,
				padding: [8, 10],
				textStyle: {
					color: "#e2e8f0",
					fontSize: 11,
					fontFamily: "ui-monospace, monospace",
				},
				formatter: (params: unknown) => {
					const list = Array.isArray(params)
						? (params as Array<{
								seriesName?: string;
								color?: string;
								value?: unknown;
								dataIndex?: number;
							}>)
						: [];
					if (list.length === 0) return "";
					const xVal =
						queryResult.columnData[xColumn]?.[list[0]?.dataIndex ?? 0];
					const xDisplay = Number.isFinite(Number(xVal))
						? `${Number(xVal).toFixed(1)} ${xUnit}`
						: "";
					const lines = [
						`<div style="color:#94a3b8;margin-bottom:4px;font-size:10px;">${xLabel}: ${xDisplay}</div>`,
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
						lines.push(
							`<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;">` +
								`<span style="display:inline-flex;align-items:center;gap:6px;">` +
								`<span style="width:6px;height:6px;border-radius:9999px;background:${traceDef?.color ?? "#cbd5e1"};"></span>` +
								`${sName}</span>` +
								`<span style="color:#f8fafc;">${valText}</span></div>`,
						);
					}
					return lines.join("");
				},
			},
			series,
		};

		chart.setOption(option, { notMerge: true, lazyUpdate: false });
	}, [queryResult, activeTraces, xColumn, xLabel, xUnit]);

	return (
		<div className="flex-1 min-h-0 flex flex-col rounded-lg border border-slate-800/80 bg-slate-900/25 overflow-hidden">
			<div className="h-10 shrink-0 border-b border-slate-800/80 px-3.5 flex items-center justify-between">
				<h2 className="text-xs font-medium tracking-wide text-slate-300">
					Synchronized Telemetry Channels
				</h2>
				<span className="text-[11px] font-mono tabular-nums text-slate-500">
					{queryResult
						? `${queryResult.rowCount.toLocaleString()} samples`
						: "—"}
				</span>
			</div>

			<div className="relative flex-1 min-h-0">
				<div ref={chartHostRef} className="h-full w-full" />
				{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
					<div className="pointer-events-none absolute inset-0 flex items-center justify-center">
						<span className="text-xs font-mono text-slate-500">
							{isLoading ? "Running DuckDB query..." : "No trace data"}
						</span>
					</div>
				)}
			</div>
		</div>
	);
}
