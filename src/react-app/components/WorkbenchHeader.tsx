import { Database, Info, Settings } from "lucide-react";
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
	onOpenInfo: () => void;
	onOpenSettings: () => void;
}

export function WorkbenchHeader({
	domains,
	activeDomainId,
	onSelectDomain,
	engineStatus,
	duckdbVersion,
	latestTimingMs,
	isBusy = false,
	onOpenInfo,
	onOpenSettings,
}: WorkbenchHeaderProps) {
	const activeDomain =
		domains.find((d) => d.id === activeDomainId) ?? domains[0];

	const statusText =
		engineStatus === "ready"
			? isBusy
				? "Querying"
				: "Ready"
			: engineStatus === "loading"
				? "Booting Wasm..."
				: "Init Error";

	return (
		<header className="sticky top-0 z-30 shrink-0 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md select-none">
			<div className="max-w-[1920px] mx-auto px-3 sm:px-4 min-h-12 py-1.5 flex flex-wrap items-center justify-between gap-2.5">
				{/* Brand & Active Cartridge */}
				<div className="flex items-center gap-2.5 min-w-0">
					<img
						src="/logo.svg"
						alt="TelemetrySQL logo"
						className="h-7 w-7 shrink-0 rounded-md ring-1 ring-slate-800"
					/>
					<div className="flex flex-col min-w-0">
						<div className="flex items-baseline gap-2">
							<span className="text-sm font-semibold tracking-tight text-slate-100">
								TelemetrySQL
							</span>
							{activeDomain && (
								<span
									className="hidden sm:inline-flex items-center rounded px-1.5 py-0.25 text-[10px] font-mono font-medium"
									style={{
										backgroundColor: `${activeDomain.accentColor}15`,
										color: activeDomain.accentColor,
										border: `1px solid ${activeDomain.accentColor}35`,
									}}
								>
									{activeDomain.codename}
								</span>
							)}
						</div>
						<span className="hidden xl:block text-[10px] text-slate-500">
							In-browser DuckDB-Wasm telemetry workbench
						</span>
					</div>
				</div>

				{/* 3-Way Domain Switcher */}
				<div className="flex items-center gap-2 order-3 sm:order-2 w-full sm:w-auto justify-center">
					<span className="hidden xl:inline text-[11px] font-medium text-slate-500">
						Dataset
					</span>
					<nav
						role="tablist"
						aria-label="Telemetry dataset"
						className="flex items-center rounded-lg border border-slate-800 bg-slate-900/70 p-0.5 w-full sm:w-auto justify-center"
					>
						{domains.map((domain) => {
							const active = domain.id === activeDomainId;
							return (
								<button
									key={domain.id}
									type="button"
									role="tab"
									aria-selected={active}
									onClick={() => onSelectDomain(domain.id)}
									className={`flex-1 sm:flex-initial px-3 py-1 rounded-md text-xs font-medium transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${
										active
											? "bg-slate-800 text-slate-50 shadow-xs ring-1 ring-slate-700/80"
											: "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40"
									}`}
								>
									<span className="inline-flex items-center justify-center gap-1.5">
										<span
											className="h-1.5 w-1.5 rounded-full transition-opacity"
											style={{
												backgroundColor: domain.accentColor,
												opacity: active ? 1 : 0.4,
											}}
										/>
										{domain.name}
									</span>
								</button>
							);
						})}
					</nav>
				</div>

				{/* DuckDB Engine Pill + Info + Settings */}
				<div className="order-2 sm:order-3 flex items-center gap-1.5">
					<button
						type="button"
						onClick={onOpenInfo}
						title="About DuckDB-Wasm in-browser SQL engine"
						className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-xs font-mono tabular-nums hover:border-slate-700 transition-colors cursor-pointer"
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
								<span className="hidden md:inline text-slate-700">·</span>
								<span className="hidden md:inline text-slate-400">
									{latestTimingMs.toFixed(1)} ms
								</span>
							</>
						)}
					</button>

					<button
						type="button"
						onClick={onOpenInfo}
						aria-label="About DuckDB Engine"
						title="About DuckDB Engine"
						className="rounded-lg border border-slate-800 bg-slate-900/60 p-1.5 text-slate-400 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
					>
						<Info className="h-4 w-4" />
					</button>

					<button
						type="button"
						onClick={onOpenSettings}
						aria-label="Workbench Settings"
						title="Settings (Theme, Font Size, Colormap)"
						className="rounded-lg border border-slate-800 bg-slate-900/60 p-1.5 text-slate-400 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
					>
						<Settings className="h-4 w-4" />
					</button>
				</div>
			</div>
		</header>
	);
}
