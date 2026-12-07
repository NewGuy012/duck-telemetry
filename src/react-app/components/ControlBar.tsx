import { RotateCcw, SlidersHorizontal } from "./icons";
import type { CSSProperties } from "react";
import type { ControlDef } from "../types/telemetry";
import { CollapsiblePanel } from "./CollapsiblePanel";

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
		<CollapsiblePanel
			as="section"
			titleId="controls-section-title"
			eyebrow="Query Parameters"
			title="Live SQL Controls"
			icon={SlidersHorizontal}
			accentColor={accentColor}
			isOpen={isOpen}
			onToggleOpen={onToggleOpen}
			toggleLabel="query parameters"
			clickableHeader
			inlineHeader
			className="shrink-0"
			style={{ "--slider-accent": accentColor } as CSSProperties}
			headerExtra={
				!isOpen && (
					<div className="hidden xl:flex items-center gap-1.5 ml-1">
						{controls.map((ctrl) => {
							const val = values[ctrl.id] ?? ctrl.defaultValue;
							return (
								<span
									key={ctrl.id}
									className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-300 whitespace-nowrap"
								>
									<span className="text-slate-500">{ctrl.label}:</span>
									<span className="text-slate-100">
										{formatControlValue(ctrl, val)}
									</span>
								</span>
							);
						})}
					</div>
				)
			}
			actions={
				hasModified && (
					<button
						type="button"
						onClick={onReset}
						disabled={disabled}
						title="Reset controls to cartridge defaults"
						className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
					>
						<RotateCcw className="h-2.5 w-2.5" />
						<span>Reset</span>
					</button>
				)
			}
		>
			<div className="bg-slate-950/40 px-3.5 py-2 flex flex-col gap-2">
				<p className="text-[11px] text-slate-400 leading-snug min-w-0">
					{subtitle}
				</p>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
					{controls.map((ctrl) => {
						const val = values[ctrl.id] ?? ctrl.defaultValue;
						const displayValue = formatControlValue(ctrl, val);
						return (
							<label
								key={ctrl.id}
								className="flex items-center gap-2.5 rounded-md border border-slate-800/90 bg-slate-900/60 px-2.5 py-1 text-[11px] select-none min-w-0"
							>
								<span className="text-slate-300 font-medium whitespace-nowrap shrink-0 sm:min-w-[6.25rem]">
									{ctrl.label}
								</span>
								<input
									type="range"
									className="telemetry-slider flex-1 min-w-12"
									min={ctrl.min}
									max={ctrl.max}
									step={ctrl.step}
									value={val}
									disabled={disabled}
									aria-label={ctrl.label}
									aria-valuetext={displayValue}
									onChange={(e) => onChange(ctrl.id, Number(e.target.value))}
								/>
								<span className="min-w-[5rem] shrink-0 rounded border border-slate-800 bg-slate-950 px-1.5 py-0.25 text-center font-mono text-[10px] tabular-nums text-slate-100">
									{displayValue}
								</span>
							</label>
						);
					})}
				</div>
			</div>
		</CollapsiblePanel>
	);
}
