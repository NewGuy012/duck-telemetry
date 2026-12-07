import { useEffect, useMemo, useState } from "react";
import {
	AlertTriangle,
	ArrowUpDown,
	Crosshair,
	Filter,
	Info,
	RotateCcw,
	ShieldAlert,
	X,
} from "lucide-react";
import type {
	AlertReport,
	InsightSeverity,
	TelemetryAlert,
	XRangeFilter,
} from "../types/telemetry";

interface AlertsModalProps {
	report: AlertReport;
	flagLabel: string;
	flagColor?: string;
	xUnit: string;
	accentColor: string;
	activeSliceRange?: XRangeFilter;
	onResetSlice?: () => void;
	onFocusAlert: (alert: TelemetryAlert) => void;
	onClose: () => void;
}

type SortMode = "severity" | "timeline";

const SEVERITY_META: Record<
	InsightSeverity,
	{
		label: string;
		badgeClass: string;
		barColor: string;
		Icon: typeof ShieldAlert;
	}
> = {
	critical: {
		label: "Critical",
		badgeClass:
			"border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300",
		barColor: "#f43f5e",
		Icon: ShieldAlert,
	},
	warning: {
		label: "Warning",
		badgeClass:
			"border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
		barColor: "#f59e0b",
		Icon: AlertTriangle,
	},
	info: {
		label: "Info",
		badgeClass:
			"border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
		barColor: "#22d3ee",
		Icon: Info,
	},
};

const SEVERITY_RANK: Record<InsightSeverity, number> = {
	critical: 0,
	warning: 1,
	info: 2,
};

function formatRangeValue(v: number): string {
	return Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
}

function formatRangeSpan(startX: number, endX: number, unit: string): string {
	if (!Number.isFinite(startX) || !Number.isFinite(endX)) return "—";
	const s = formatRangeValue(startX);
	const e = formatRangeValue(endX);
	const suffix = unit ? ` ${unit}` : "";
	return s === e ? `${s}${suffix}` : `${s}–${e}${suffix}`;
}

export function AlertsModal({
	report,
	flagLabel,
	flagColor = "#f43f5e",
	xUnit,
	accentColor,
	activeSliceRange,
	onResetSlice,
	onFocusAlert,
	onClose,
}: AlertsModalProps) {
	const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
		null,
	);
	const [sortMode, setSortMode] = useState<SortMode>("severity");

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onClose]);

	const activeCategoryId =
		selectedCategoryId &&
		report.categories.some((cat) => cat.id === selectedCategoryId)
			? selectedCategoryId
			: null;

	const categoryStats = useMemo(() => {
		const stats = new Map<string, { eventCount: number; pointCount: number }>();
		for (const alert of report.alerts) {
			const prev = stats.get(alert.categoryId) ?? {
				eventCount: 0,
				pointCount: 0,
			};
			prev.eventCount += 1;
			prev.pointCount += alert.pointCount;
			stats.set(alert.categoryId, prev);
		}
		return stats;
	}, [report.alerts]);

	const visibleAlerts = useMemo(() => {
		const filtered = activeCategoryId
			? report.alerts.filter((a) => a.categoryId === activeCategoryId)
			: report.alerts;

		return [...filtered].sort((a, b) => {
			if (sortMode === "timeline") {
				const aFinite = Number.isFinite(a.startX);
				const bFinite = Number.isFinite(b.startX);
				if (aFinite && bFinite && a.startX !== b.startX) {
					return a.startX - b.startX;
				}
				return b.pointCount - a.pointCount;
			}
			return (
				SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
				b.pointCount - a.pointCount ||
				a.startX - b.startX
			);
		});
	}, [report.alerts, activeCategoryId, sortMode]);

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="alerts-modal-title"
			onClick={onClose}
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4"
		>
			<div
				onClick={(e) => e.stopPropagation()}
				className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden text-slate-100"
			>
				{/* Header */}
				<div className="shrink-0 border-b border-slate-800 bg-slate-950/75 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
					<div className="flex items-center gap-2.5 min-w-0">
						<span
							className="h-2.5 w-2.5 rounded-full shrink-0"
							style={{ backgroundColor: flagColor }}
						/>
						<div className="min-w-0">
							<div className="flex flex-wrap items-center gap-2">
								<h2
									id="alerts-modal-title"
									className="text-sm sm:text-base font-semibold text-slate-100 leading-snug"
								>
									{report.title}
								</h2>
								<span className="inline-flex items-center rounded border border-rose-500/35 bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-rose-700 dark:text-rose-300">
									{report.totalFlaggedPoints.toLocaleString()} {flagLabel} ·{" "}
									{report.alerts.length}{" "}
									{report.alerts.length === 1 ? "event" : "events"}
								</span>
							</div>
						</div>
					</div>

					<div className="flex items-center gap-2 shrink-0">
						{activeSliceRange && onResetSlice && (
							<button
								type="button"
								onClick={onResetSlice}
								title="Clear active slice filter to inspect all alerts across the full dataset"
								className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-mono text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 transition-colors cursor-pointer"
							>
								<RotateCcw className="h-3 w-3" />
								<span>
									Slice{" "}
									{formatRangeSpan(
										activeSliceRange.startVal,
										activeSliceRange.endVal,
										xUnit,
									)}{" "}
									· Show All
								</span>
							</button>
						)}

						<button
							type="button"
							onClick={onClose}
							aria-label="Close alerts modal"
							className="rounded-lg border border-slate-800 bg-slate-950/80 p-1.5 text-slate-400 hover:text-slate-100 hover:border-slate-700 transition-colors cursor-pointer"
						>
							<X className="h-4 w-4" />
						</button>
					</div>
				</div>

				{/* Scrollable Body */}
				<div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4">
					{/* Active Rule Banner */}
					<div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-slate-300">
						<Filter
							className="h-3.5 w-3.5 mt-0.5 shrink-0"
							style={{ color: accentColor }}
						/>
						<div className="min-w-0 leading-relaxed">
							<span className="font-semibold text-slate-100">
								Detection Rule:{" "}
							</span>
							<span className="font-mono text-[11px] text-slate-300">
								{report.ruleSummary}
							</span>
						</div>
					</div>

					{/* Category Breakdown */}
					{report.categories.length > 0 && (
						<section aria-labelledby="alert-categories-heading" className="flex flex-col gap-2">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<h3
									id="alert-categories-heading"
									className="text-xs font-semibold uppercase tracking-wider text-slate-400"
								>
									Alert Categories ({report.categories.length})
								</h3>
								{activeCategoryId ? (
									<button
										type="button"
										onClick={() => setSelectedCategoryId(null)}
										className="text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
									>
										Show all {report.alerts.length} events
									</button>
								) : (
									<span className="text-[11px] text-slate-400">
										Select a category to filter events
									</span>
								)}
							</div>

							<div
								className={`grid gap-2 ${
									report.categories.length === 1
										? "grid-cols-1"
										: report.categories.length === 2 ||
											  report.categories.length === 4
											? "grid-cols-1 sm:grid-cols-2"
											: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
								}`}
							>
								{report.categories.map((cat) => {
									const stats = categoryStats.get(cat.id) ?? {
										eventCount: 0,
										pointCount: 0,
									};
									const pct =
										report.totalFlaggedPoints > 0
											? Math.round(
													(stats.pointCount / report.totalFlaggedPoints) * 100,
												)
											: 0;
									const meta = SEVERITY_META[cat.severity];
									const Icon = meta.Icon;
									const isSelected = activeCategoryId === cat.id;

									return (
										<button
											key={cat.id}
											type="button"
											aria-pressed={isSelected}
											onClick={() =>
												setSelectedCategoryId((prev) =>
													prev === cat.id ? null : cat.id,
												)
											}
											style={
												isSelected
													? {
															borderColor: accentColor,
															backgroundColor: `${accentColor}14`,
														}
													: undefined
											}
											className={`text-left rounded-xl border p-3 transition-colors cursor-pointer flex flex-col gap-1.5 ${
												isSelected
													? "shadow-xs"
													: "border-slate-800 bg-slate-950/55 hover:border-slate-700 hover:bg-slate-950/90"
											}`}
										>
											<div className="flex items-start justify-between gap-2">
												<div className="flex items-center gap-1.5 min-w-0">
													<Icon className="h-3.5 w-3.5 shrink-0 text-slate-300" />
													<span className="text-xs font-semibold text-slate-100 leading-snug">
														{cat.label}
													</span>
												</div>
												<span
													className={`shrink-0 rounded border px-1.5 py-0.25 text-[10px] font-mono tabular-nums ${meta.badgeClass}`}
												>
													{stats.pointCount.toLocaleString()} pts ({pct}%)
												</span>
											</div>

											<div className="h-1 w-full rounded-full bg-slate-800 overflow-hidden">
												<div
													className="h-full rounded-full transition-all"
													style={{
														width: `${Math.max(pct, 4)}%`,
														backgroundColor: meta.barColor,
													}}
												/>
											</div>

											<p className="text-[11px] leading-relaxed text-slate-400">
												{cat.description}
											</p>

											<span className="text-[10px] font-mono text-slate-500 mt-auto">
												{stats.eventCount}{" "}
												{stats.eventCount === 1 ? "event" : "events"}
											</span>
										</button>
									);
								})}
							</div>
						</section>
					)}

					{/* Individual Alert Explanations */}
					<section aria-labelledby="alert-events-heading" className="flex flex-col gap-2.5">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h3
								id="alert-events-heading"
								className="text-xs font-semibold uppercase tracking-wider text-slate-400"
							>
								Explained Alert Events ({visibleAlerts.length})
							</h3>

							<div
								role="group"
								aria-label="Sort alerts"
								className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-950/80 p-0.5 text-[11px]"
							>
								<span className="px-1.5 text-slate-500 inline-flex items-center gap-1">
									<ArrowUpDown className="h-3 w-3" />
								</span>
								{(
									[
										{ id: "severity", label: "Severity" },
										{ id: "timeline", label: "Timeline" },
									] as const
								).map((opt) => (
									<button
										key={opt.id}
										type="button"
										aria-pressed={sortMode === opt.id}
										onClick={() => setSortMode(opt.id)}
										className={`rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer ${
											sortMode === opt.id
												? "bg-slate-800 text-slate-100"
												: "text-slate-400 hover:text-slate-200"
										}`}
									>
										{opt.label}
									</button>
								))}
							</div>
						</div>

						{visibleAlerts.length === 0 ? (
							<div className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-center text-xs font-mono text-slate-400">
								No active alerts match the current thresholds or filters.
							</div>
						) : (
							<div className="flex flex-col gap-2.5">
								{visibleAlerts.map((alert) => {
									const meta = SEVERITY_META[alert.severity];
									const Icon = meta.Icon;
									const canFocus =
										Number.isFinite(alert.focusStartX) &&
										Number.isFinite(alert.focusEndX) &&
										alert.peakIndex >= 0;

									return (
										<article
											key={alert.id}
											className="rounded-xl border border-slate-800/90 bg-slate-950/55 p-3.5 flex flex-col gap-2.5"
										>
											{/* Alert Header Row */}
											<div className="flex flex-wrap items-start justify-between gap-2">
												<div className="flex flex-wrap items-center gap-2 min-w-0">
													<span
														className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${meta.badgeClass}`}
													>
														<Icon className="h-3 w-3" />
														{meta.label}
													</span>
													<span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
														{alert.categoryLabel}
													</span>
													<h4 className="text-xs sm:text-sm font-semibold text-slate-100">
														{alert.title}
													</h4>
												</div>

												<div className="flex flex-wrap items-center gap-1.5 shrink-0">
													<span
														className={`rounded border px-1.5 py-0.5 text-[10px] font-mono tabular-nums ${meta.badgeClass}`}
													>
														{alert.metricBadge}
													</span>
													<span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-300">
														{formatRangeSpan(alert.startX, alert.endX, xUnit)}
													</span>
													<span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-400">
														{alert.pointCount.toLocaleString()} pts
													</span>
												</div>
											</div>

											{/* Threshold & Telemetry Context Facts */}
											<div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono tabular-nums">
												<span className="rounded border border-slate-800/90 bg-slate-900/70 px-1.5 py-0.5 text-slate-300">
													{alert.thresholdLabel}
												</span>
												{alert.telemetryFacts.map((fact) => (
													<span
														key={fact.label}
														className="rounded border border-slate-800/80 bg-slate-900/50 px-1.5 py-0.5 text-slate-400"
													>
														<span className="text-slate-500">
															{fact.label}:{" "}
														</span>
														<span className="text-slate-200">{fact.value}</span>
													</span>
												))}
											</div>

											{/* Structured Explanations */}
											<div className="text-xs leading-relaxed text-slate-300 space-y-1.5">
												<p>
													<span className="font-semibold text-slate-100">
														What triggered:{" "}
													</span>
													{alert.explanation}
												</p>
												<p>
													<span className="font-semibold text-slate-100">
														Why it happened:{" "}
													</span>
													{alert.cause}
												</p>
												<p className="text-slate-400">
													<span className="font-semibold text-slate-200">
														Recommended action:{" "}
													</span>
													{alert.recommendation}
												</p>
											</div>

											{canFocus && (
												<div className="pt-0.5 flex justify-end">
													<button
														type="button"
														onClick={() => onFocusAlert(alert)}
														className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-slate-600 hover:bg-slate-800 transition-colors cursor-pointer"
													>
														<Crosshair
															className="h-3.5 w-3.5"
															style={{ color: accentColor }}
														/>
														<span>Focus on Map &amp; Traces</span>
													</button>
												</div>
											)}
										</article>
									);
								})}
							</div>
						)}
					</section>
				</div>
			</div>
		</div>
	);
}
