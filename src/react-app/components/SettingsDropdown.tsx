import { useCallback, useRef, useState } from "react";
import { Moon, Palette, RotateCcw, Settings, Sun, Type } from "./icons";
import {
	DEFAULT_WORKBENCH_SETTINGS,
	type FontSizePreset,
	type ThemeMode,
	type WorkbenchSettings,
} from "../types/telemetry";
import {
	COLORMAP_OPTIONS,
	buildLegendGradient,
	type ColormapPreset,
} from "../utils/colorScales";
import { useDismissible } from "./uiHelpers";

interface SettingsDropdownProps {
	settings: WorkbenchSettings;
	onChangeSettings: (next: WorkbenchSettings) => void;
	defaultOpen?: boolean;
}

const THEME_OPTIONS: ReadonlyArray<{ id: ThemeMode; label: string; Icon: typeof Moon }> = [
	{ id: "dark", label: "Dark", Icon: Moon },
	{ id: "light", label: "Light", Icon: Sun },
];

const FONT_SIZE_OPTIONS: ReadonlyArray<{
	id: FontSizePreset;
	label: string;
	detail: string;
}> = [
	{ id: "sm", label: "Compact", detail: "14px" },
	{ id: "md", label: "Default", detail: "16px" },
	{ id: "lg", label: "Large", detail: "18px" },
];

export function SettingsDropdown({
	settings,
	onChangeSettings,
	defaultOpen = false,
}: SettingsDropdownProps) {
	const [isOpen, setIsOpen] = useState(defaultOpen);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const close = useCallback(() => setIsOpen(false), []);
	useDismissible(isOpen, rootRef, close);

	const selectedColormapMeta =
		COLORMAP_OPTIONS.find((c) => c.id === settings.colormap) ?? COLORMAP_OPTIONS[0];
	const isDefaultSettings =
		settings.theme === DEFAULT_WORKBENCH_SETTINGS.theme &&
		settings.fontSize === DEFAULT_WORKBENCH_SETTINGS.fontSize &&
		settings.colormap === DEFAULT_WORKBENCH_SETTINGS.colormap;

	return (
		<div ref={rootRef} className="relative">
			<button
				type="button"
				onClick={() => setIsOpen((o) => !o)}
				aria-haspopup="dialog"
				aria-expanded={isOpen}
				aria-label="Settings"
				title="Settings (Theme, Font Size, Colormap)"
				className={`rounded-lg border p-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${
					isOpen
						? "border-slate-700 bg-slate-800/80 text-slate-100"
						: "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-100"
				}`}
			>
				<Settings className="h-4 w-4" />
			</button>

			{isOpen && (
				<div
					role="dialog"
					aria-labelledby="settings-dropdown-title"
					className="absolute right-0 mt-1.5 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-700/90 bg-slate-900/95 backdrop-blur-md shadow-2xl z-40 overflow-hidden text-slate-100"
				>
					<div className="border-b border-slate-800 bg-slate-950/70 px-3.5 py-2.5 flex items-center justify-between gap-2">
						<h2
							id="settings-dropdown-title"
							className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-100"
						>
							<Settings className="h-3.5 w-3.5 text-slate-400" />
							<span>Settings</span>
						</h2>
						<button
							type="button"
							disabled={isDefaultSettings}
							onClick={() => onChangeSettings(DEFAULT_WORKBENCH_SETTINGS)}
							className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors ${
								isDefaultSettings
									? "border-slate-800/60 bg-slate-950/40 text-slate-500 cursor-not-allowed"
									: "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer"
							}`}
						>
							<RotateCcw className="h-3 w-3" />
							<span>Reset</span>
						</button>
					</div>

					<div className="p-3.5 flex flex-col gap-4 max-h-[calc(100vh-5rem)] overflow-y-auto">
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
								className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-1"
							>
								{THEME_OPTIONS.map(({ id, label, Icon }) => {
									const active = settings.theme === id;
									return (
										<button
											key={id}
											type="button"
											aria-pressed={active}
											onClick={() => onChangeSettings({ ...settings, theme: id })}
											className={`inline-flex items-center justify-center gap-2 rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer ${
												active
													? "bg-slate-800 text-slate-50 shadow-xs ring-1 ring-slate-700"
													: "text-slate-400 hover:text-slate-200"
											}`}
										>
											<Icon className="h-3.5 w-3.5" />
											<span>{label}</span>
										</button>
									);
								})}
							</div>
						</div>

						<div className="flex flex-col gap-2">
							<span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
								<Type className="h-3.5 w-3.5 text-slate-400" />
								<span>Font Size</span>
							</span>
							<div
								role="group"
								aria-label="Font size selection"
								className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-1"
							>
								{FONT_SIZE_OPTIONS.map((opt) => {
									const active = settings.fontSize === opt.id;
									return (
										<button
											key={opt.id}
											type="button"
											aria-pressed={active}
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

							<div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
								{(["sequential", "diverging"] as const).map((kind) => (
									<div key={kind} className="flex flex-col gap-1">
										<span className="text-[10px] font-mono capitalize text-slate-400">
											{kind}
										</span>
										<div
											className="h-2 w-full rounded-full"
											style={{
												background: buildLegendGradient(kind, settings.colormap),
											}}
										/>
									</div>
								))}
							</div>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
