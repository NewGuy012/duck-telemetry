import { RotateCcw } from "lucide-react";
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
		<div
			className="min-h-11 shrink-0 border-b border-slate-800/80 bg-slate-950/80 px-4 py-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-2"
			style={{ "--slider-accent": accentColor } as CSSProperties}
		>
			<p className="text-xs text-slate-400 truncate max-w-md">{subtitle}</p>

			<div className="flex flex-wrap items-center gap-5">
				{controls.map((ctrl) => {
					const val = values[ctrl.id] ?? ctrl.defaultValue;
					const displayValue = ctrl.format
						? ctrl.format(val)
						: `${val}${ctrl.unit ? ` ${ctrl.unit}` : ""}`;

					return (
						<label
							key={ctrl.id}
							className="flex items-center gap-2.5 text-xs select-none"
						>
							<span className="text-slate-400 font-medium">{ctrl.label}</span>
							<input
								type="range"
								className="telemetry-slider w-28 sm:w-32"
								min={ctrl.min}
								max={ctrl.max}
								step={ctrl.step}
								value={val}
								disabled={disabled}
								onChange={(e) => onChange(ctrl.id, Number(e.target.value))}
							/>
							<span className="w-16 text-right font-mono tabular-nums text-slate-200">
								{displayValue}
							</span>
						</label>
					);
				})}

				{hasModified && (
					<button
						type="button"
						onClick={onReset}
						disabled={disabled}
						className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-slate-400 hover:bg-slate-800/70 hover:text-slate-200 transition-colors cursor-pointer"
						title="Reset controls to defaults"
					>
						<RotateCcw className="h-3 w-3" />
						Reset
					</button>
				)}
			</div>
		</div>
	);
}
