import { useMemo } from "react";
import {
	AlertTriangle,
	ChevronDown,
	Crosshair,
	Info,
	RotateCcw,
	ShieldAlert,
} from "lucide-react";
import { getAxisBounds } from "../cartridges/analysisHelpers";
import type {
	EngineeringInsight,
	InsightSeverity,
	QueryResult,
} from "../types/telemetry";
import type { SliceWindow } from "./TimeSliceBar";

interface EngineersAnalysisProps {
	insights: EngineeringInsight[];
	queryResult: QueryResult | null;
	xColumn: string;
	xUnit: string;
	accentColor: string;
	sliceWindow: SliceWindow;
	isOpen: boolean;
	isLoading?: boolean;
	onToggleOpen: () => void;
	onChangeSlice: (next: SliceWindow) => void;
	onHoverIndex: (index: number | null) => void;
}

function getSeverityStyle(severity: InsightSeverity): {
	dotClass: string;
	badgeClass: string;
	Icon: typeof ShieldAlert;
} {
	switch (severity) {
		case "critical":
			return {
				dotClass: "bg-rose-500",
				badgeClass:
					"border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300",
				Icon: ShieldAlert,
			};
		case "warning":
			return {
				dotClass: "bg-amber-500",
				badgeClass:
					"border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
				Icon: AlertTriangle,
			};
		default:
			return {
				dotClass: "bg-cyan-500",
				badgeClass:
					"border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
				Icon: Info,
			};
	}
}

function formatRangeVal(v: number): string {
	return Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
}

export function EngineersAnalysis({
	insights,
	queryResult,
	xColumn,
	xUnit,
	accentColor,
	sliceWindow,
	isOpen,
	isLoading = false,
	onToggleOpen,
	onChangeSlice,
	onHoverIndex,
}: EngineersAnalysisProps) {
	const xBounds = useMemo(() => {
		if (!queryResult) return { xMin: 0, xMax: 100 };
		return getAxisBounds(queryResult.columnData[xColumn], queryResult.rowCount);
	}, [queryResult, xColumn]);

	const isSliced = sliceWindow.startPct > 0.05 || sliceWindow.endPct < 99.95;

	const toSliceWindow = (startX: number, endX: number): SliceWindow => {
		const span = Math.max(xBounds.xMax - xBounds.xMin, 1e-6);
		const rawStart = ((startX - xBounds.xMin) / span) * 100;
		const rawEnd = ((endX - xBounds.xMin) / span) * 100;
		const startPct = Math.max(0, Math.min(99.5, rawStart));
		const endPct = Math.min(100, Math.max(startPct + 0.5, rawEnd));
		return { startPct, endPct };
	};

	return (
		<div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-800/90 bg-slate-900/45 overflow-hidden">
			{/* Condensed Section Header */}
			<div
				className={`shrink-0 bg-slate-900/60 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 select-none ${
					isOpen ? "border-b border-slate-800/80" : ""
				}`}
			>
				<div className="flex items-center gap-2 min-w-0 flex-1 basis-40 overflow-hidden">
					<Crosshair
						className="h-3.5 w-3.5 shrink-0"
						style={{ color: accentColor }}
					/>
					<span
						className="text-[10px] font-semibold uppercase tracking-wider shrink-0"
						style={{ color: accentColor }}
					>
						Engineer&apos;s Analysis
					</span>
					<h2
						id="analysis-section-title"
						className="text-xs font-semibold text-slate-100 truncate"
					>
						Points of Interest
					</h2>
				</div>

				<div className="flex items-center gap-1.5 shrink-0">
					<span className="hidden sm:inline-flex rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-400">
						{insights.length} findings
					</span>

					{isOpen && isSliced && (
						<button
							type="button"
							onClick={() => onChangeSlice({ startPct: 0, endPct: 100 })}
							title="Reset slice to full signal"
							className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
						>
							<RotateCcw className="h-2.5 w-2.5" />
							<span>Reset</span>
						</button>
					)}

					<button
						type="button"
						onClick={onToggleOpen}
						aria-expanded={isOpen}
						aria-label={
							isOpen
								? "Collapse engineer's analysis"
								: "Expand engineer's analysis"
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

			{/* Findings List */}
			{isOpen && (
				<div className="flex-1 min-h-0 overflow-y-auto bg-slate-950/40 p-2.5 flex flex-col gap-2">
					{isLoading && insights.length === 0 ? (
						<div className="flex-1 flex items-center justify-center py-6">
							<span className="text-xs font-mono text-slate-400">
								Analyzing telemetry channels...
							</span>
						</div>
					) : insights.length === 0 ? (
						<div className="flex-1 flex items-center justify-center py-6 text-center px-4">
							<span className="text-xs font-mono text-slate-400">
								No points of interest detected for current query columns.
							</span>
						</div>
					) : (
						insights.map((item) => {
							const target = toSliceWindow(item.startX, item.endX);
							const isActive =
								Math.abs(sliceWindow.startPct - target.startPct) < 0.8 &&
								Math.abs(sliceWindow.endPct - target.endPct) < 0.8;
							const { badgeClass, Icon } = getSeverityStyle(item.severity);

							return (
								<button
									key={item.id}
									type="button"
									onClick={() => {
										onChangeSlice(target);
										onHoverIndex(item.peakIndex);
									}}
									onMouseEnter={() => onHoverIndex(item.peakIndex)}
									onMouseLeave={() => onHoverIndex(null)}
									style={
										isActive
											? {
													borderColor: accentColor,
													backgroundColor: `${accentColor}10`,
												}
											: undefined
									}
									className={`w-full text-left rounded-lg border p-2.5 transition-colors cursor-pointer flex flex-col gap-1.5 ${
										isActive
											? "shadow-xs"
											: "border-slate-800/90 bg-slate-900/55 hover:border-slate-700 hover:bg-slate-900/85"
									}`}
								>
									{/* Card Top Row */}
									<div className="flex flex-wrap items-center justify-between gap-1.5">
										<div className="flex items-center gap-1.5 min-w-0">
											<Icon className="h-3.5 w-3.5 shrink-0 text-slate-300" />
											<span className="text-xs font-semibold text-slate-100 truncate">
												{item.title}
											</span>
										</div>

										<div className="flex flex-wrap items-center gap-1.5 shrink-0">
											<span
												className={`inline-flex items-center rounded border px-1.5 py-0.25 text-[10px] font-mono tabular-nums ${badgeClass}`}
											>
												{item.metricBadge}
											</span>
											<span className="rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.25 text-[10px] font-mono tabular-nums text-slate-400">
												{formatRangeVal(item.startX)}–{formatRangeVal(item.endX)}{" "}
												{xUnit}
											</span>
											{isActive && (
												<span
													className="rounded px-1.5 py-0.25 text-[9px] font-semibold uppercase tracking-wider"
													style={{
														backgroundColor: `${accentColor}22`,
														color: accentColor,
													}}
												>
													Synced
												</span>
											)}
										</div>
									</div>

									{/* Issue & Solutions */}
									<div className="text-[11px] leading-snug text-slate-400 space-y-0.5">
										<p>
											<span className="font-semibold text-slate-300">
												Issue:{" "}
											</span>
											{item.issue}
										</p>
										<p>
											<span className="font-semibold text-slate-300">
												Solutions:{" "}
											</span>
											{item.solutions}
										</p>
									</div>
								</button>
							);
						})
					)}
				</div>
			)}
		</div>
	);
}
