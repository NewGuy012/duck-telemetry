import { Cpu, Database, Info, ShieldCheck, X } from "./icons";
import type { EngineStatus } from "../types/telemetry";
import { useEscapeKey } from "./uiHelpers";

interface WorkbenchModalProps {
	onClose: () => void;
	engineStatus: EngineStatus;
	duckdbVersion: string | null;
	latestTimingMs: number | null;
	rowCount: number | null;
	activeDomainName: string;
	activeCodename: string;
	featureBadge: string;
	accentColor: string;
}

const STATUS_META: Record<EngineStatus, { label: string; className: string }> = {
	ready: { label: "Ready (Web Worker)", className: "text-emerald-600 dark:text-emerald-400" },
	loading: { label: "Booting Wasm...", className: "text-amber-600 dark:text-amber-400" },
	error: { label: "Error", className: "text-rose-600 dark:text-rose-400" },
};

export function WorkbenchModal({
	onClose,
	engineStatus,
	duckdbVersion,
	latestTimingMs,
	rowCount,
	activeDomainName,
	activeCodename,
	featureBadge,
	accentColor,
}: WorkbenchModalProps) {
	useEscapeKey(true, onClose);
	const statusInfo = STATUS_META[engineStatus];

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="workbench-modal-title"
			onClick={onClose}
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
		>
			<div
				onClick={(e) => e.stopPropagation()}
				className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden text-slate-100"
			>
				<div className="border-b border-slate-800 bg-slate-950/60 px-4 py-2.5 flex items-center justify-between gap-3">
					<div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
						<Info className="h-3.5 w-3.5 text-slate-400" />
						<span>About DuckDB</span>
					</div>

					<button
						type="button"
						onClick={onClose}
						aria-label="Close modal"
						className="rounded-lg border border-slate-800 bg-slate-950/80 p-1.5 text-slate-400 hover:text-slate-100 hover:border-slate-700 transition-colors cursor-pointer"
					>
						<X className="h-4 w-4" />
					</button>
				</div>

				<div className="p-5 flex flex-col gap-4 max-h-[80vh] overflow-y-auto">
					<div className="flex items-start gap-3">
						<div
							className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
							style={{
								borderColor: `${accentColor}40`,
								backgroundColor: `${accentColor}15`,
								color: accentColor,
							}}
						>
							<Database className="h-5 w-5" />
						</div>
						<div className="min-w-0">
							<h2
								id="workbench-modal-title"
								className="text-base font-semibold text-slate-100"
							>
								Powered by DuckDB-Wasm
							</h2>
							<p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
								Duck Telemetry runs the full DuckDB analytical SQL engine directly
								inside your browser via a Web Worker—with zero backend database
								or server queries.
							</p>
						</div>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						<div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
							<div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
								<Cpu className="h-3 w-3" />
								<span>SQL Engine</span>
							</div>
							<div className="mt-1 text-xs font-mono text-slate-100">
								DuckDB-Wasm {duckdbVersion ?? "Initializing..."}
							</div>
							<div className="mt-0.5 text-[11px] text-slate-400">
								Status:{" "}
								<span className={`font-medium ${statusInfo.className}`}>
									{statusInfo.label}
								</span>
							</div>
						</div>

						<div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
							<div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
								<ShieldCheck className="h-3 w-3" />
								<span>Active Session</span>
							</div>
							<div className="mt-1 text-xs font-mono text-slate-100 truncate">
								{activeDomainName} ({activeCodename})
							</div>
							<div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-400">
								{rowCount !== null ? `${rowCount.toLocaleString()} rows` : "—"} ·{" "}
								{latestTimingMs !== null ? `${latestTimingMs.toFixed(1)} ms` : "—"}
							</div>
						</div>
					</div>

					<div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 flex flex-col gap-2 text-xs text-slate-300">
						<div className="font-semibold text-slate-100">
							How DuckDB Powers This Workbench
						</div>
						<ul className="list-disc pl-4 space-y-1.5 text-[11px] text-slate-400 leading-relaxed">
							<li>
								<strong className="text-slate-200">In-Memory SQL Tables:</strong>{" "}
								Synthesizes 10,000–50,000 high-frequency samples locally using{" "}
								<code className="font-mono">generate_series()</code> and window
								functions.
							</li>
							<li>
								<strong className="text-slate-200">Live Analytical Queries:</strong>{" "}
								Current dataset showcases{" "}
								<span className="font-mono text-slate-200">{featureBadge}</span>
								. Moving any slider rewrites and re-runs SQL in milliseconds.
							</li>
							<li>
								<strong className="text-slate-200">Interactive SQL & EXPLAIN:</strong>{" "}
								Inspect highlighted SQL, run read-only custom queries (
								<code className="font-mono">Cmd/Ctrl+Enter</code>), or inspect
								physical <code className="font-mono">EXPLAIN</code> plans.
							</li>
						</ul>
					</div>

					<div className="rounded-xl border border-slate-800 bg-slate-950/40 px-3.5 py-2.5 text-[11px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
						<span>
							<strong className="text-slate-200">Map Slice:</strong> Click start
							&amp; end points
						</span>
						<span>
							<strong className="text-slate-200">Chart Zoom:</strong> Drag to
							box-zoom or scroll
						</span>
						<span>
							<strong className="text-slate-200">Reset:</strong> Double-click any
							chart
						</span>
					</div>
				</div>
			</div>
		</div>
	);
}
