import { ChevronDown, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { CSSProperties } from "react";
import type { ControlDef } from "../types/telemetry";

interface ControlBarProps {
	subtitle: string;
	accentColor: string;
	controls: ControlDef[];
	values: Record<string, number>;
	isOpen: boolean;
	onToggleOpen: () => void;
	onChange: (id: string, value: number) => void;
	onReset: () => void;
	disabled?: boolean;
}

function formatControlValue(ctrl: ControlDef, val: number): string {
	return ctrl.format
		? ctrl.format(val)
		: `${val}${ctrl.unit ? ` ${ctrl.unit}` : ""}`;
}

export function ControlBar({
	subtitle,
	accentColor,
	controls,
	values,
	isOpen,
	onToggleOpen,
	onChange,
	onReset,
	disabled = false,
}: ControlBarProps) {
	const hasModified = controls.some(
		(ctrl) => (values[ctrl.id] ?? ctrl.defaultValue) !== ctrl.defaultValue,
	);

	return (
		<section
			aria-labelledby="controls-section-title"
			className="shrink-0 rounded-xl border border-slate-800/90 bg-slate-900/45 overflow-hidden"
			style={{ "--slider-accent": accentColor } as CSSProperties}
		>
			{/* Compact Header Strip */}
			<div className="px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 select-none bg-slate-900/60">
				<button
					type="button"
					onClick={onToggleOpen}
					aria-expanded={isOpen}
					className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group"
				>
					<SlidersHorizontal
						className="h-3.5 w-3.5 shrink-0"
						style={{ color: accentColor }}
					/>
					<span
						className="text-[10px] font-semibold uppercase tracking-wider shrink-0"
						style={{ color: accentColor }}
					>
						Query Parameters
					</span>
					<h2
						id="controls-section-title"
						className="text-xs font-semibold text-slate-200 group-hover:text-white transition-colors shrink-0"
					>
						Live SQL Controls
					</h2>

					{/* Inline current-value pills when collapsed */}
					{!isOpen && (
						<div className="hidden sm:flex items-center gap-1.5 min-w-0 overflow-hidden ml-1">
							{controls.map((ctrl) => {
								const val = values[ctrl.id] ?? ctrl.defaultValue;
								return (
									<span
										key={ctrl.id}
										className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-300 truncate"
									>
										<span className="text-slate-500">{ctrl.label}:</span>
										<span className="text-slate-100">
											{formatControlValue(ctrl, val)}
										</span>
									</span>
								);
							})}
						</div>
					)}
				</button>

				<div className="flex items-center gap-1.5 shrink-0">
					{hasModified && (
						<button
							type="button"
							onClick={onReset}
							disabled={disabled}
							className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
							title="Reset controls to cartridge defaults"
						>
							<RotateCcw className="h-2.5 w-2.5" />
							<span>Reset</span>
						</button>
					)}

					<button
						type="button"
						onClick={onToggleOpen}
						aria-expanded={isOpen}
						aria-label={isOpen ? "Collapse query parameters" : "Expand query parameters"}
						className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950/80 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
					>
						<span>{isOpen ? "Hide" : "Show"}</span>
						<ChevronDown
							className={`h-3 w-3 transition-transform duration-150 ${
								isOpen ? "rotate-180" : ""
							}`}
						/>
					</button>
				</div>
			</div>

			{/* Condensed Expanded Controls */}
			{isOpen && (
				<div className="border-t border-slate-800/80 bg-slate-950/40 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
					<p className="text-[11px] text-slate-400 truncate max-w-full">
						{subtitle}
					</p>

					<div className="flex flex-wrap items-center gap-2">
						{controls.map((ctrl) => {
							const val = values[ctrl.id] ?? ctrl.defaultValue;
							const displayValue = formatControlValue(ctrl, val);

							return (
								<label
									key={ctrl.id}
									className="flex items-center gap-2.5 rounded-md border border-slate-800/90 bg-slate-900/60 px-2.5 py-1 text-[11px] select-none"
								>
									<span className="text-slate-300 font-medium whitespace-nowrap">
										{ctrl.label}
									</span>
									<input
										type="range"
										className="telemetry-slider w-24"
										min={ctrl.min}
										max={ctrl.max}
										step={ctrl.step}
										value={val}
										disabled={disabled}
										aria-label={ctrl.label}
										aria-valuetext={displayValue}
										onChange={(e) => onChange(ctrl.id, Number(e.target.value))}
									/>
									<span className="min-w-[3.25rem] rounded border border-slate-800 bg-slate-950 px-1.5 py-0.25 text-center font-mono text-[10px] tabular-nums text-slate-100">
										{displayValue}
									</span>
								</label>
							);
						})}

						<button
							type="button"
							onClick={onReset}
							disabled={disabled || !hasModified}
							className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition-colors ${
								hasModified && !disabled
									? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer"
									: "border-slate-800/60 bg-slate-950/40 text-slate-600 cursor-not-allowed"
							}`}
							title="Reset controls to cartridge defaults"
						>
							<RotateCcw className="h-2.5 w-2.5" />
							<span>Reset</span>
						</button>
					</div>
				</div>
			)}
		</section>
	);
}
