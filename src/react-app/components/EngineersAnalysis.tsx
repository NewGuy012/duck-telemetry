import { useMemo } from "react";
import {
	AlertTriangle,
	Crosshair,
	Info,
	RotateCcw,
	ShieldAlert,
} from "lucide-react";
import type {
	InsightSeverity,
	KpiTone,
	QueryResult,
	SessionAnalysis,
} from "../types/telemetry";
import {
	FULL_SLICE,
	getAxisBounds,
	isSliceActive,
	rangeToSliceWindow,
	type SliceWindow,
} from "../utils/slice";
import { CollapsiblePanel } from "./CollapsiblePanel";

export type AnalysisScope = "slice" | "full";

interface EngineersAnalysisProps {
	analysis: SessionAnalysis;
	analysisScope: AnalysisScope;
	onChangeScope: (scope: AnalysisScope) => void;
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

const KPI_TONE_STYLE: Record<
	KpiTone,
	{ cardClass: string; valueClass: string }
> = {
	neutral: {
		cardClass: "border-slate-800/90 bg-slate-900/55",
		valueClass: "text-slate-100",
	},
	positive: {
		cardClass: "border-emerald-500/35 bg-emerald-500/10",
		valueClass: "text-emerald-700 dark:text-emerald-300",
	},
	warning: {
		cardClass: "border-amber-500/35 bg-amber-500/10",
		valueClass: "text-amber-700 dark:text-amber-300",
	},
	critical: {
		cardClass: "border-rose-500/35 bg-rose-500/10",
		valueClass: "text-rose-700 dark:text-rose-300",
	},
};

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
	analysis,
	analysisScope,
	onChangeScope,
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
	const { kpis, insights } = analysis;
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
					{isOpen && isSliced && (
						<div
							role="group"
							aria-label="Analysis scope"
							className="inline-flex items-center rounded border border-slate-800 bg-slate-950/80 p-0.5 text-[10px]"
						>
							{(
								[
									{ id: "slice", label: "Active Slice" },
									{ id: "full", label: "Full Run" },
								] as const
							).map((opt) => (
								<button
									key={opt.id}
									type="button"
									aria-pressed={analysisScope === opt.id}
									onClick={() => onChangeScope(opt.id)}
									className={`rounded px-1.5 py-0.25 font-medium transition-colors cursor-pointer ${
										analysisScope === opt.id
											? "bg-slate-800 text-slate-100"
											: "text-slate-400 hover:text-slate-200"
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>
					)}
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
				{kpis.length > 0 && (
					<div
						aria-label="Telemetry summary KPIs"
						className="grid grid-cols-2 lg:grid-cols-4 gap-2 shrink-0"
					>
						{kpis.map((kpi) => {
							const toneStyle = KPI_TONE_STYLE[kpi.tone ?? "neutral"];
							return (
								<div
									key={kpi.id}
									className={`rounded-lg border px-2.5 py-2 flex flex-col gap-0.5 ${toneStyle.cardClass}`}
								>
									<span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 leading-tight">
										{kpi.label}
									</span>
									<span
										className={`text-xs sm:text-sm font-mono font-semibold tabular-nums leading-snug ${toneStyle.valueClass}`}
									>
										{kpi.value}
									</span>
									{kpi.detail && (
										<span className="text-[10px] font-mono text-slate-400 leading-tight">
											{kpi.detail}
										</span>
									)}
								</div>
							);
						})}
					</div>
				)}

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
