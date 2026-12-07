import { useCallback, useRef, useState } from "react";
import { Check, ChevronDown, Info } from "./icons";
import type { DomainId, WorkbenchSettings } from "../types/telemetry";
import { SettingsDropdown } from "./SettingsDropdown";
import { useDismissible } from "./uiHelpers";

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
	settings: WorkbenchSettings;
	onChangeSettings: (next: WorkbenchSettings) => void;
	onOpenInfo: () => void;
}

export function WorkbenchHeader({
	domains,
	activeDomainId,
	onSelectDomain,
	settings,
	onChangeSettings,
	onOpenInfo,
}: WorkbenchHeaderProps) {
	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const closeMenu = useCallback(() => setIsMenuOpen(false), []);
	useDismissible(isMenuOpen, menuRef, closeMenu);

	const activeDomain = domains.find((d) => d.id === activeDomainId) ?? domains[0];

	return (
		<header className="sticky top-0 z-30 shrink-0 border-b border-slate-800 bg-slate-950/95 backdrop-blur-md select-none">
			<div className="max-w-[1920px] mx-auto px-3 sm:px-4 min-h-11 py-1.5 grid grid-cols-[1fr_auto] md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1.5">
				<div className="flex items-center gap-2.5 min-w-0 justify-self-start">
					<img src="/logo.svg" alt="Duck Telemetry logo" className="h-6 w-6 shrink-0 rounded-xs ring-1 ring-slate-800" />
					<div className="flex flex-col min-w-0">
						<div className="flex items-center gap-2 min-w-0">
							<span className="text-xs sm:text-sm font-semibold uppercase tracking-[0.16em] text-slate-50 whitespace-nowrap">
								Duck Telemetry
							</span>
							{activeDomain && (
								<span
									className="hidden sm:inline-flex md:hidden lg:inline-flex items-center rounded-xs px-1.5 py-0.25 text-[10px] font-mono uppercase tracking-wider font-medium shrink-0"
									style={{
										backgroundColor: `${activeDomain.accentColor}16`,
										color: activeDomain.accentColor,
										border: `1px solid ${activeDomain.accentColor}40`,
									}}
								>
									{activeDomain.codename}
								</span>
							)}
						</div>
						<span className="hidden xl:block text-[9px] font-mono uppercase tracking-[0.14em] text-slate-500 truncate">
							Mission Control · In-Browser DuckDB-Wasm Workbench
						</span>
					</div>
				</div>

				<div className="col-span-2 md:col-span-1 order-3 md:order-2 flex items-center justify-center gap-2 justify-self-center w-full md:w-auto min-w-0">
					<span className="text-[10px] font-mono uppercase tracking-[0.12em] text-slate-400 shrink-0 whitespace-nowrap">
						Select Domain:
					</span>
					<div ref={menuRef} className="relative min-w-0">
						<button
							type="button"
							onClick={() => setIsMenuOpen((o) => !o)}
							aria-haspopup="menu"
							aria-expanded={isMenuOpen}
							aria-label={`Telemetry dataset: ${activeDomain?.name ?? "Select dataset"}`}
							className="min-w-[11rem] inline-flex items-center justify-between gap-2.5 rounded-xs border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-100 hover:border-slate-700 hover:bg-slate-800/80 transition-colors cursor-pointer"
						>
							<span className="inline-flex items-center gap-2 min-w-0">
								{activeDomain && <span className="h-2 w-2 rounded-xs shrink-0" style={{ backgroundColor: activeDomain.accentColor }} />}
								<span className="truncate font-mono uppercase tracking-wider text-[11px]">{activeDomain?.name ?? "Select dataset"}</span>
							</span>
							<ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150 ${isMenuOpen ? "rotate-180" : ""}`} />
						</button>

						{isMenuOpen && (
							<div
								role="menu"
								aria-label="Telemetry dataset"
								className="absolute right-0 sm:right-auto sm:left-1/2 sm:-translate-x-1/2 mt-1 w-68 max-w-[calc(100vw-1.5rem)] rounded-xs border border-slate-700 bg-slate-950 shadow-2xl z-40 overflow-hidden"
							>
								<div className="border-b border-slate-800 bg-slate-900 px-3 py-1.5 text-[10px] font-mono font-semibold uppercase tracking-[0.14em] text-slate-400">
									Telemetry Dataset
								</div>
								<div className="p-1 flex flex-col gap-0.5">
									{domains.map((domain) => {
										const active = domain.id === activeDomainId;
										return (
											<button
												key={domain.id}
												type="button"
												role="menuitemradio"
												aria-checked={active}
												onClick={() => { onSelectDomain(domain.id); setIsMenuOpen(false); }}
												className={`w-full flex items-center justify-between gap-2 rounded-xs px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
													active ? "bg-slate-900 text-slate-50" : "text-slate-300 hover:bg-slate-900/70 hover:text-slate-100"
												}`}
											>
												<span className="inline-flex items-center gap-2 min-w-0">
													<span className="h-2 w-2 rounded-xs shrink-0" style={{ backgroundColor: domain.accentColor, opacity: active ? 1 : 0.65 }} />
													<span className="font-medium truncate">{domain.name}</span>
												</span>
												<span className="inline-flex items-center gap-1.5 shrink-0">
													<span
														className="rounded-xs px-1.5 py-0.25 text-[10px] font-mono font-medium"
														style={{ backgroundColor: `${domain.accentColor}15`, color: domain.accentColor, border: `1px solid ${domain.accentColor}35` }}
													>
														{domain.codename}
													</span>
													<Check className={`h-3.5 w-3.5 ${active ? "opacity-100" : "opacity-0"}`} style={{ color: domain.accentColor }} />
												</span>
											</button>
										);
									})}
								</div>
							</div>
						)}
					</div>
				</div>

				<div className="order-2 md:order-3 flex items-center gap-1.5 justify-self-end shrink-0">
					<button
						type="button"
						onClick={onOpenInfo}
						aria-label="About DuckDB Engine"
						title="About DuckDB Engine"
						className="rounded-xs border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
					>
						<Info className="h-4 w-4" />
					</button>
					<SettingsDropdown settings={settings} onChangeSettings={onChangeSettings} />
				</div>
			</div>
		</header>
	);
}
