import { Database } from "./icons";
import type { EngineStatus } from "../types/telemetry";

interface WorkbenchFooterProps {
	engineStatus: EngineStatus;
	duckdbVersion: string | null;
	latestTimingMs: number | null;
	isBusy?: boolean;
	onOpenInfo: () => void;
}

export function WorkbenchFooter({
	engineStatus,
	duckdbVersion,
	latestTimingMs,
	isBusy = false,
	onOpenInfo,
}: WorkbenchFooterProps) {
	const statusText =
		engineStatus === "ready"
			? isBusy
				? "Querying"
				: "Ready"
			: engineStatus === "loading"
				? "Booting Wasm..."
				: "Init Error";

	return (
		<footer
			aria-label="Engine status"
			className="sticky bottom-0 z-20 shrink-0 border-t border-slate-800/90 bg-slate-950/90 backdrop-blur-md select-none"
		>
			<div className="max-w-[1920px] mx-auto px-3 sm:px-4 py-1.5 flex items-center justify-end">
				<button
					type="button"
					onClick={onOpenInfo}
					title="About DuckDB-Wasm in-browser SQL engine"
					className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1 text-xs font-mono tabular-nums hover:border-slate-700 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
				>
					<span
						className={`h-2 w-2 rounded-full shrink-0 ${
							engineStatus === "ready"
								? isBusy
									? "bg-cyan-400 animate-pulse"
									: "bg-emerald-400"
								: engineStatus === "loading"
									? "bg-amber-400 animate-pulse"
									: "bg-rose-500"
						}`}
					/>
					<Database className="h-3.5 w-3.5 text-slate-400 shrink-0" />
					<span className="text-slate-200 font-medium">
						{engineStatus === "ready"
							? `DuckDB ${duckdbVersion ?? ""}`.trim()
							: statusText}
					</span>
					{latestTimingMs !== null && engineStatus === "ready" && (
						<>
							<span className="text-slate-700">·</span>
							<span className="text-slate-400">
								{latestTimingMs.toFixed(1)} ms
							</span>
						</>
					)}
				</button>
			</div>
		</footer>
	);
}
