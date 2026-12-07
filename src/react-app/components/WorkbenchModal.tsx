import { useEffect } from "react";
import {
	Cpu,
	Database,
	Info,
	Moon,
	Palette,
	RotateCcw,
	Settings,
	ShieldCheck,
	Sun,
	Type,
	X,
} from "lucide-react";
import type { EngineStatus } from "../db/useDuckDB";
import {
	DEFAULT_WORKBENCH_SETTINGS,
	type FontSizePreset,
	type WorkbenchSettings,
} from "../types/telemetry";
import {
	COLORMAP_OPTIONS,
	buildLegendGradient,
	type ColormapPreset,
} from "../utils/colorScales";

export type ModalTab = "info" | "settings";

interface WorkbenchModalProps {
	isOpen: boolean;
	activeTab: ModalTab;
	onChangeTab: (tab: ModalTab) => void;
	onClose: () => void;
	settings: WorkbenchSettings;
	onChangeSettings: (next: WorkbenchSettings) => void;
	engineStatus: EngineStatus;
	duckdbVersion: string | null;
	latestTimingMs: number | null;
	rowCount: number | null;
	activeDomainName: string;
	activeCodename: string;
	featureBadge: string;
	accentColor: string;
}

const FONT_SIZE_OPTIONS: Array<{
	id: FontSizePreset;
	label: string;
	detail: string;
}> = [
	{ id: "sm", label: "Compact", detail: "14px" },
	{ id: "md", label: "Default", detail: "16px" },
	{ id: "lg", label: "Large", detail: "18px" },
];

export function WorkbenchModal({
	isOpen,
	activeTab,
	onChangeTab,
	onClose,
	settings,
	onChangeSettings,
	engineStatus,
	duckdbVersion,
	latestTimingMs,
	rowCount,
	activeDomainName,
	activeCodename,
	featureBadge,
	accentColor,
}: WorkbenchModalProps) {
	useEffect(() => {
		if (!isOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				onClose();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isOpen, onClose]);

	if (!isOpen) return null;

	const selectedColormapMeta =
		COLORMAP_OPTIONS.find((c) => c.id === settings.colormap) ??
		COLORMAP_OPTIONS[0];

	const isDefaultSettings =
		settings.theme === DEFAULT_WORKBENCH_SETTINGS.theme &&
		settings.fontSize === DEFAULT_WORKBENCH_SETTINGS.fontSize &&
		settings.colormap === DEFAULT_WORKBENCH_SETTINGS.colormap;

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
				{/* Modal Top Tab Header */}
				<div className="border-b border-slate-800 bg-slate-950/60 px-4 py-2.5 flex items-center justify-between gap-3">
					<div className="flex items-center gap-1.5" role="tablist">
						<button
							type="button"
							role="tab"
							aria-selected={activeTab === "info"}
							onClick={() => onChangeTab("info")}
							className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
								activeTab === "info"
									? "bg-slate-800 text-slate-50 ring-1 ring-slate-700"
									: "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40"
							}`}
						>
							<Info className="h-3.5 w-3.5" />
							<span>About DuckDB</span>
						</button>

						<button
							type="button"
							role="tab"
							aria-selected={activeTab === "settings"}
							onClick={() => onChangeTab("settings")}
							className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
								activeTab === "settings"
									? "bg-slate-800 text-slate-50 ring-1 ring-slate-700"
									: "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40"
							}`}
						>
							<Settings className="h-3.5 w-3.5" />
							<span>Settings</span>
						</button>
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

				{/* Tab Content */}
				{activeTab === "info" ? (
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
									TelemetrySQL runs the full DuckDB analytical SQL engine directly
									inside your browser via a Web Worker—with zero backend
									database or server queries.
								</p>
							</div>
						</div>

						{/* Live Engine Details */}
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
									<span className="font-medium text-emerald-600 dark:text-emerald-400">
										{engineStatus === "ready"
											? "Ready (Web Worker)"
											: engineStatus === "loading"
												? "Booting Wasm..."
												: "Error"}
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
									{latestTimingMs !== null
										? `${latestTimingMs.toFixed(1)} ms`
										: "—"}
								</div>
							</div>
						</div>

						{/* Architecture & Capabilities */}
						<div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 flex flex-col gap-2 text-xs text-slate-300">
							<div className="font-semibold text-slate-100">
								How DuckDB Powers This Workbench
							</div>
							<ul className="list-disc pl-4 space-y-1.5 text-[11px] text-slate-400 leading-relaxed">
								<li>
									<strong className="text-slate-200">In-Memory SQL Tables:</strong>{" "}
									Synthesizes 10,000–50,000 high-frequency samples locally in
									DuckDB using <code className="font-mono">generate_series()</code>{" "}
									and window functions.
								</li>
								<li>
									<strong className="text-slate-200">Live Analytical Queries:</strong>{" "}
									Current dataset showcases{" "}
									<span className="font-mono text-slate-200">{featureBadge}</span>
									. Moving any parameter slider rewrites and re-runs the SQL
									query in milliseconds.
								</li>
								<li>
									<strong className="text-slate-200">Interactive SQL & EXPLAIN:</strong>{" "}
									Open the SQL View to inspect live syntax-highlighted SQL, edit
									custom queries (<code className="font-mono">Cmd/Ctrl+Enter</code>
									), or view DuckDB&apos;s physical <code className="font-mono">EXPLAIN</code>{" "}
									plan.
								</li>
							</ul>
						</div>

						{/* Quick Tips */}
						<div className="rounded-xl border border-slate-800 bg-slate-950/40 px-3.5 py-2.5 text-[11px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
							<span>
								<strong className="text-slate-200">Map Slice:</strong> Click
								start &amp; end points
							</span>
							<span>
								<strong className="text-slate-200">Chart Zoom:</strong> Drag to
								box-zoom or scroll
							</span>
							<span>
								<strong className="text-slate-200">Reset:</strong> Double-click
								any chart
							</span>
						</div>
					</div>
				) : (
					<div className="p-5 flex flex-col gap-5 max-h-[80vh] overflow-y-auto">
						<div className="flex items-center justify-between gap-2">
							<div>
								<h2
									id="workbench-modal-title"
									className="text-base font-semibold text-slate-100"
								>
									Workbench Settings
								</h2>
								<p className="text-xs text-slate-400">
									Customize theme, typography scale, and spatial colormap
								</p>
							</div>
							<button
								type="button"
								disabled={isDefaultSettings}
								onClick={() => onChangeSettings(DEFAULT_WORKBENCH_SETTINGS)}
								className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
									isDefaultSettings
										? "border-slate-800/60 bg-slate-950/40 text-slate-500 cursor-not-allowed"
										: "border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 cursor-pointer"
								}`}
							>
								<RotateCcw className="h-3 w-3" />
								<span>Reset</span>
							</button>
						</div>

						{/* Theme Setting */}
						<div className="flex flex-col gap-2">
							<span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
								{settings.theme === "dark" ? (
									<Moon className="h-3.5 w-3.5 text-slate-400" />
								) : (
									<Sun className="h-3.5 w-3.5 text-amber-500" />
								)}
								<span>Theme</span>
							</span>
							<div
								role="group"
								aria-label="Theme selection"
								className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-1"
							>
								<button
									type="button"
									onClick={() =>
										onChangeSettings({ ...settings, theme: "dark" })
									}
									className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer ${
										settings.theme === "dark"
											? "bg-slate-800 text-slate-50 shadow-xs ring-1 ring-slate-700"
											: "text-slate-400 hover:text-slate-200"
									}`}
								>
									<Moon className="h-3.5 w-3.5" />
									<span>Dark</span>
								</button>
								<button
									type="button"
									onClick={() =>
										onChangeSettings({ ...settings, theme: "light" })
									}
									className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-colors cursor-pointer ${
										settings.theme === "light"
											? "bg-slate-800 text-slate-50 shadow-xs ring-1 ring-slate-700"
											: "text-slate-400 hover:text-slate-200"
									}`}
								>
									<Sun className="h-3.5 w-3.5" />
									<span>Light</span>
								</button>
							</div>
						</div>

						{/* Font Size Setting */}
						<div className="flex flex-col gap-2">
							<span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
								<Type className="h-3.5 w-3.5 text-slate-400" />
								<span>Font Size</span>
							</span>
							<div
								role="group"
								aria-label="Font size selection"
								className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-1"
							>
								{FONT_SIZE_OPTIONS.map((opt) => {
									const active = settings.fontSize === opt.id;
									return (
										<button
											key={opt.id}
											type="button"
											onClick={() =>
												onChangeSettings({ ...settings, fontSize: opt.id })
											}
											className={`flex flex-col items-center justify-center rounded-lg py-1.5 text-xs transition-colors cursor-pointer ${
												active
													? "bg-slate-800 text-slate-50 shadow-xs ring-1 ring-slate-700 font-medium"
													: "text-slate-400 hover:text-slate-200"
											}`}
										>
											<span>{opt.label}</span>
											<span className="text-[10px] font-mono text-slate-400">
												{opt.detail}
											</span>
										</button>
									);
								})}
							</div>
						</div>

						{/* Colormap Dropdown Setting */}
						<div className="flex flex-col gap-2">
							<label
								htmlFor="settings-colormap-select"
								className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200"
							>
								<Palette className="h-3.5 w-3.5 text-slate-400" />
								<span>Spatial Colormap</span>
							</label>
							<select
								id="settings-colormap-select"
								value={settings.colormap}
								onChange={(e) =>
									onChangeSettings({
										...settings,
										colormap: e.target.value as ColormapPreset,
									})
								}
								className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-100 focus:border-cyan-500/60 focus:outline-none cursor-pointer"
							>
								{COLORMAP_OPTIONS.map((opt) => (
									<option key={opt.id} value={opt.id}>
										{opt.label}
									</option>
								))}
							</select>
							<p className="text-[11px] text-slate-400">
								{selectedColormapMeta.description}
							</p>

							{/* Live Gradient Preview */}
							<div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
								<div className="flex flex-col gap-1">
									<span className="text-[10px] font-mono text-slate-400">
										Sequential
									</span>
									<div
										className="h-2.5 w-full rounded-full"
										style={{
											background: buildLegendGradient(
												"sequential",
												settings.colormap,
											),
										}}
									/>
								</div>
								<div className="flex flex-col gap-1">
									<span className="text-[10px] font-mono text-slate-400">
										Diverging
									</span>
									<div
										className="h-2.5 w-full rounded-full"
										style={{
											background: buildLegendGradient(
												"diverging",
												settings.colormap,
											),
										}}
									/>
								</div>
							</div>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
