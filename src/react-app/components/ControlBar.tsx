import { RotateCcw, SlidersHorizontal } from "lucide-react";
import type { CSSProperties } from "react";
import type { ControlDef } from "../types/telemetry";

interface ControlBarProps {
	subtitle: string;
	accentColor: string;
	controls: ControlDef[];
	values: Record<string, number>;
	onChange: (id: string, value: number) => void;
	onReset: () => void;
	disabled?: boolean;
}

export function ControlBar({
	subtitle,
	accentColor,
	controls,
	values,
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
			className="shrink-0 rounded-xl border border-slate-800/90 bg-slate-900/45 px-4 py-2.5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5"
			style={{ "--slider-accent": accentColor } as CSSProperties}
		>
			{/* Section Title & Purpose */}
			<div className="flex items-start gap-2.5 min-w-0">
				<div
					className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
					style={{
						borderColor: `${accentColor}35`,
						backgroundColor: `${accentColor}12`,
						color: accentColor,
					}}
				>
					<SlidersHorizontal className="h-3.5 w-3.5" />
				</div>
				<div className="min-w-0">
					<div className="flex items-center gap-2">
						<span
							className="text-[10px] font-semibold uppercase tracking-wider"
							style={{ color: accentColor }}
						>
							Query Parameters
						</span>
						<h2
							id="controls-section-title"
							className="text-xs font-semibold text-slate-100"
						>
							Live SQL Controls
						</h2>
					</div>
					<p className="text-[11px] text-slate-400 truncate">
						Adjust sliders to re-query DuckDB in real time — {subtitle}
					</p>
				</div>
			</div>

			{/* Slider Controls */}
			<div className="flex flex-wrap items-center gap-2.5">
				{controls.map((ctrl) => {
					const val = values[ctrl.id] ?? ctrl.defaultValue;
					const displayValue = ctrl.format
						? ctrl.format(val)
						: `${val}${ctrl.unit ? ` ${ctrl.unit}` : ""}`;

					return (
						<label
							key={ctrl.id}
							className="flex items-center gap-3 rounded-lg border border-slate-800/90 bg-slate-950/60 px-3 py-1.5 text-xs select-none"
						>
							<span className="text-slate-300 font-medium whitespace-nowrap">
								{ctrl.label}
							</span>
							<input
								type="range"
								className="telemetry-slider w-24 sm:w-28"
								min={ctrl.min}
								max={ctrl.max}
								step={ctrl.step}
								value={val}
								disabled={disabled}
								aria-label={ctrl.label}
								aria-valuetext={displayValue}
								onChange={(e) => onChange(ctrl.id, Number(e.target.value))}
							/>
							<span className="min-w-[3.75rem] rounded border border-slate-800 bg-slate-900 px-2 py-0.5 text-center font-mono text-[11px] tabular-nums text-slate-100">
								{displayValue}
							</span>
						</label>
					);
				})}

				<button
					type="button"
					onClick={onReset}
					disabled={disabled || !hasModified}
					className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
						hasModified && !disabled
							? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer"
							: "border-slate-800/60 bg-slate-950/40 text-slate-600 cursor-not-allowed"
					}`}
					title="Reset controls to cartridge defaults"
				>
					<RotateCcw className="h-3 w-3" />
					Reset
				</button>
			</div>
		</section>
	);
}
