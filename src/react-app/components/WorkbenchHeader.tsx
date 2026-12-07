import { Activity, Database } from "lucide-react";
import type { EngineStatus } from "../db/useDuckDB";
import type { DomainId } from "../types/telemetry";

export interface DomainTabItem {
	id: DomainId;
	name: string;
	codename: string;
	accentColor: string;
}

interface WorkbenchHeaderProps {
	domains: DomainTabItem[];
	activeDomainId: DomainId;
	onSelectDomain: (id: DomainId) => void;
	engineStatus: EngineStatus;
	duckdbVersion: string | null;
	latestTimingMs: number | null;
	isBusy?: boolean;
}

export function WorkbenchHeader({
	domains,
	activeDomainId,
	onSelectDomain,
	engineStatus,
	duckdbVersion,
	latestTimingMs,
	isBusy = false,
}: WorkbenchHeaderProps) {
	const activeDomain =
		domains.find((d) => d.id === activeDomainId) ?? domains[0];

	return (
		<header className="h-12 shrink-0 border-b border-slate-800/80 bg-slate-950 px-4 flex items-center justify-between gap-4 select-none">
			{/* Brand & Active Cartridge */}
			<div className="flex items-center gap-2.5 min-w-0">
				<div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-800 bg-slate-900/70">
					<Activity
						className="h-3.5 w-3.5"
						style={{ color: activeDomain?.accentColor ?? "#22d3ee" }}
					/>
				</div>
				<div className="flex items-baseline gap-2 min-w-0">
					<span className="text-sm font-semibold tracking-tight text-slate-100">
						TelemetrySQL
					</span>
					{activeDomain && (
						<span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 font-mono truncate">
							<span>/</span>
							<span className="text-slate-400">{activeDomain.codename}</span>
						</span>
					)}
				</div>
			</div>

			{/* 3-Way Domain Switcher */}
			<nav
				aria-label="Telemetry domain"
				className="flex items-center rounded-lg border border-slate-800/80 bg-slate-900/50 p-0.5"
			>
				{domains.map((domain) => {
					const active = domain.id === activeDomainId;
					return (
						<button
							key={domain.id}
							type="button"
							onClick={() => onSelectDomain(domain.id)}
							className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
								active
									? "bg-slate-800 text-slate-100 shadow-xs"
									: "text-slate-400 hover:text-slate-200"
							}`}
						>
							<span className="inline-flex items-center gap-1.5">
								<span
									className="h-1.5 w-1.5 rounded-full transition-opacity"
									style={{
										backgroundColor: domain.accentColor,
										opacity: active ? 1 : 0.35,
									}}
								/>
								{domain.name}
							</span>
						</button>
					);
				})}
			</nav>

			{/* DuckDB Runtime Status Pill */}
			<div className="flex items-center gap-2 rounded-md border border-slate-800/80 bg-slate-900/40 px-2.5 py-1 text-xs font-mono tabular-nums">
				<span
					className={`h-1.5 w-1.5 rounded-full ${
						engineStatus === "ready"
							? isBusy
								? "bg-cyan-400 animate-pulse"
								: "bg-emerald-400"
							: engineStatus === "loading"
								? "bg-amber-400 animate-pulse"
								: "bg-rose-500"
					}`}
				/>
				<Database className="h-3 w-3 text-slate-500" />
				<span className="text-slate-300">
					{engineStatus === "ready"
						? duckdbVersion ?? "DuckDB"
						: engineStatus === "loading"
							? "Booting Wasm..."
							: "Init Error"}
				</span>
				{latestTimingMs !== null && engineStatus === "ready" && (
					<>
						<span className="text-slate-700">·</span>
						<span className="text-slate-400">
							{latestTimingMs.toFixed(1)} ms
						</span>
					</>
				)}
			</div>
		</header>
	);
}
