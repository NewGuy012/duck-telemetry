import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Database, Info, Settings } from "lucide-react";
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
	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!isMenuOpen) return;

		const handlePointerDown = (e: PointerEvent) => {
			if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
				setIsMenuOpen(false);
			}
		};

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setIsMenuOpen(false);
			}
		};

		document.addEventListener("pointerdown", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("pointerdown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isMenuOpen]);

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
						alt="Duck Telemetry logo"
						className="h-7 w-7 shrink-0 rounded-md ring-1 ring-slate-800"
					/>
					<div className="flex flex-col min-w-0">
						<div className="flex items-baseline gap-2">
							<span className="text-sm font-semibold tracking-tight text-slate-100">
								Duck Telemetry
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

				{/* Dataset Dropdown Switcher */}
				<div className="flex items-center gap-2 order-3 sm:order-2 w-full sm:w-auto justify-center">
					<span className="hidden xl:inline text-[11px] font-medium text-slate-500">
						Dataset
					</span>
					<div ref={menuRef} className="relative w-full sm:w-auto">
						<button
							type="button"
							onClick={() => setIsMenuOpen((o) => !o)}
							aria-haspopup="menu"
							aria-expanded={isMenuOpen}
							aria-label={`Telemetry dataset: ${activeDomain?.name ?? "Select dataset"}`}
							className="w-full sm:w-auto min-w-[10.5rem] inline-flex items-center justify-between gap-2.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-slate-700 hover:bg-slate-800/80 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
						>
							<span className="inline-flex items-center gap-2 min-w-0">
								{activeDomain && (
									<span
										className="h-2 w-2 rounded-full shrink-0"
										style={{ backgroundColor: activeDomain.accentColor }}
									/>
								)}
								<span className="truncate">
									{activeDomain?.name ?? "Select dataset"}
								</span>
							</span>
							<ChevronDown
								className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150 ${
									isMenuOpen ? "rotate-180" : ""
								}`}
							/>
						</button>

						{isMenuOpen && (
							<div
								role="menu"
								aria-label="Telemetry dataset"
								className="absolute left-0 sm:left-1/2 sm:-translate-x-1/2 mt-1.5 w-full sm:w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-700/90 bg-slate-950/95 backdrop-blur-md shadow-2xl z-40 overflow-hidden"
							>
								<div className="border-b border-slate-800 bg-slate-900/70 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
									Telemetry Dataset
								</div>
								<div className="p-1.5 flex flex-col gap-0.5">
									{domains.map((domain) => {
										const active = domain.id === activeDomainId;
										return (
											<button
												key={domain.id}
												type="button"
												role="menuitemradio"
												aria-checked={active}
												onClick={() => {
													onSelectDomain(domain.id);
													setIsMenuOpen(false);
												}}
												className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${
													active
														? "bg-slate-900/90 text-slate-50"
														: "text-slate-300 hover:bg-slate-900/60 hover:text-slate-100"
												}`}
											>
												<span className="inline-flex items-center gap-2 min-w-0">
													<span
														className="h-2 w-2 rounded-full shrink-0"
														style={{
															backgroundColor: domain.accentColor,
															opacity: active ? 1 : 0.65,
														}}
													/>
													<span className="font-medium truncate">
														{domain.name}
													</span>
												</span>
												<span className="inline-flex items-center gap-2 shrink-0">
													<span
														className="rounded px-1.5 py-0.25 text-[10px] font-mono font-medium"
														style={{
															backgroundColor: `${domain.accentColor}15`,
															color: domain.accentColor,
															border: `1px solid ${domain.accentColor}35`,
														}}
													>
														{domain.codename}
													</span>
													<Check
														className={`h-3.5 w-3.5 ${
															active ? "opacity-100" : "opacity-0"
														}`}
														style={{ color: domain.accentColor }}
													/>
												</span>
											</button>
										);
									})}
								</div>
							</div>
						)}
					</div>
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
