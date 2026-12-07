import { useMemo } from "react";
import {
	AlertTriangle,
	Crosshair,
	Info,
	RotateCcw,
	ShieldAlert,
} from "lucide-react";
import type {
	EngineeringInsight,
	InsightSeverity,
	QueryResult,
} from "../types/telemetry";
import {
	FULL_SLICE,
	getAxisBounds,
	isSliceActive,
	rangeToSliceWindow,
	type SliceWindow,
} from "../utils/slice";
import { CollapsiblePanel } from "./CollapsiblePanel";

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

const SEVERITY_STYLE: Record<
	InsightSeverity,
	{ badgeClass: string; Icon: typeof ShieldAlert }
> = {
	critical: {
		badgeClass:
			"border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300",
		Icon: ShieldAlert,
	},
	warning: {
		badgeClass:
			"border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
		Icon: AlertTriangle,
	},
	info: {
		badgeClass:
			"border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
		Icon: Info,
	},
};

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
	const xBounds = useMemo(
		() =>
			queryResult
				? getAxisBounds(queryResult.columnData[xColumn], queryResult.rowCount)
				: { xMin: 0, xMax: 100 },
		[queryResult, xColumn],
	);

	const isSliced = isSliceActive(sliceWindow);

	return (
		<CollapsiblePanel
			titleId="analysis-section-title"
			eyebrow="Engineer's Analysis"
			title="Points of Interest"
			icon={Crosshair}
			accentColor={accentColor}
			isOpen={isOpen}
			onToggleOpen={onToggleOpen}
			toggleLabel="engineer's analysis"
			actions={
				<>
					<span className="hidden sm:inline-flex rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-400">
						{insights.length} findings
					</span>
					{isOpen && isSliced && (
						<button
							type="button"
							onClick={() => onChangeSlice(FULL_SLICE)}
							title="Reset slice to full signal"
							className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
						>
							<RotateCcw className="h-2.5 w-2.5" />
							<span>Reset</span>
						</button>
					)}
				</>
			}
		>
			<div className="flex-1 min-h-0 overflow-y-auto bg-slate-950/40 p-3 flex flex-col gap-2.5">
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
						const target = rangeToSliceWindow(
							item.startX,
							item.endX,
							xBounds.xMin,
							xBounds.xMax,
						);
						const isActive =
							Math.abs(sliceWindow.startPct - target.startPct) < 0.8 &&
							Math.abs(sliceWindow.endPct - target.endPct) < 0.8;
						const { badgeClass, Icon } = SEVERITY_STYLE[item.severity];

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
												backgroundColor: `${accentColor}14`,
											}
										: undefined
								}
								className={`w-full text-left rounded-lg border p-3 transition-colors cursor-pointer flex flex-col gap-2 ${
									isActive
										? "shadow-xs"
										: "border-slate-800/90 bg-slate-900/55 hover:border-slate-700 hover:bg-slate-900/85"
								}`}
							>
								<div className="flex flex-wrap items-center justify-between gap-1.5">
									<div className="flex items-center gap-1.5 min-w-0">
										<Icon className="h-3.5 w-3.5 shrink-0 text-slate-300" />
										<span className="text-xs font-semibold text-slate-100 leading-snug">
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

								<div className="text-[11px] leading-relaxed text-slate-400 space-y-1">
									<p>
										<span className="font-semibold text-slate-300">Issue: </span>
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
		</CollapsiblePanel>
	);
}
