import { useCallback, useRef, useState } from "react";
import { Check, ChevronDown, ListFilter } from "./icons";
import type { TraceDef } from "../types/telemetry";
import { useDismissible } from "./uiHelpers";

interface SignalDropdownProps {
	traces: TraceDef[];
	selectedColumns: string[];
	availableColumns: Set<string> | null;
	accentColor: string;
	onToggleColumn: (column: string) => void;
	onSelectDefaults: () => void;
	onSelectAll: () => void;
}

export function SignalDropdown({
	traces,
	selectedColumns,
	availableColumns,
	accentColor,
	onToggleColumn,
	onSelectDefaults,
	onSelectAll,
}: SignalDropdownProps) {
	const [isOpen, setIsOpen] = useState(false);
	const [menuAlign, setMenuAlign] = useState<"left" | "right">("left");
	const rootRef = useRef<HTMLDivElement | null>(null);
	const selectedSet = new Set(selectedColumns);
	const close = useCallback(() => setIsOpen(false), []);
	useDismissible(isOpen, rootRef, close);

	const visibleCount = traces.filter((t) => selectedSet.has(t.column)).length;

	const handleToggle = () => {
		if (!isOpen && rootRef.current && typeof window !== "undefined") {
			const rect = rootRef.current.getBoundingClientRect();
			const menuWidth = 288;
			const overflowsRight = rect.left + menuWidth > window.innerWidth - 12;
			const fitsRightAligned = rect.right - menuWidth >= 12;
			setMenuAlign(overflowsRight && fitsRightAligned ? "right" : "left");
		}
		setIsOpen((o) => !o);
	};

	return (
		<div ref={rootRef} className="relative">
			<button
				type="button"
				onClick={handleToggle}
				aria-haspopup="menu"
				aria-expanded={isOpen}
				className="inline-flex items-center gap-1.5 rounded-xs border border-slate-700/80 bg-slate-950 px-2 py-0.5 text-[11px] font-mono uppercase tracking-wider text-slate-200 hover:border-slate-600 hover:text-slate-50 transition-colors cursor-pointer"
			>
				<ListFilter className="h-3 w-3 text-slate-400" />
				<span>Signals</span>
				<span className="rounded-xs px-1 py-0.25 text-[10px] tabular-nums" style={{ backgroundColor: `${accentColor}1c`, color: accentColor }}>
					{visibleCount}/{traces.length}
				</span>
				<ChevronDown className={`h-3 w-3 text-slate-400 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`} />
			</button>

			{isOpen && (
				<div
					role="menu"
					aria-label="Select telemetry signals"
					className={`absolute ${menuAlign === "right" ? "right-0" : "left-0"} mt-1 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-xs border border-slate-700 bg-slate-950 shadow-2xl z-40 overflow-hidden`}
				>
					<div className="border-b border-slate-800 px-3 py-1.5 flex items-center justify-between gap-2 bg-slate-900">
						<span className="text-[10px] font-mono uppercase tracking-[0.14em] text-slate-400">Channels</span>
						<div className="flex items-center gap-1">
							<button type="button" onClick={onSelectDefaults} className="rounded-xs border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono text-slate-300 hover:bg-slate-800 cursor-pointer">
								Main
							</button>
							<button type="button" onClick={onSelectAll} className="rounded-xs border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono text-slate-300 hover:bg-slate-800 cursor-pointer">
								All ({traces.length})
							</button>
						</div>
					</div>

					<div className="max-h-72 overflow-y-auto p-1 flex flex-col gap-0.5">
						{traces.map((trace) => {
							const checked = selectedSet.has(trace.column);
							const isMain = trace.defaultVisible !== false && !trace.isDerived;
							const inQuery = !availableColumns || availableColumns.has(trace.column);

							return (
								<button
									key={trace.column}
									type="button"
									role="menuitemcheckbox"
									aria-checked={checked}
									onClick={() => onToggleColumn(trace.column)}
									className={`w-full flex items-center justify-between gap-2 rounded-xs px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
										checked ? "bg-slate-900 text-slate-100 hover:bg-slate-800/80" : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
									}`}
								>
									<span className="flex items-center gap-2 min-w-0">
										<span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-xs border ${checked ? "border-sky-400/70 bg-sky-400/20 text-sky-300" : "border-slate-700 bg-slate-950 text-transparent"}`}>
											<Check className="h-2.5 w-2.5" />
										</span>
										<span className="h-2 w-2 rounded-xs shrink-0" style={{ backgroundColor: trace.color }} />
										<span className="truncate font-medium">{trace.label}</span>
										{trace.unit && <span className="text-[10px] font-mono text-slate-500 shrink-0">({trace.unit})</span>}
									</span>
									<span className="flex items-center gap-1 shrink-0">
										{trace.isDerived && (
											<span className="rounded-xs border border-sky-400/40 bg-sky-400/15 px-1 text-[9px] font-mono text-sky-300">SQL</span>
										)}
										{!inQuery && (
											<span className="rounded-xs border border-amber-500/35 bg-amber-500/10 px-1 text-[9px] font-mono text-amber-300">missing</span>
										)}
										{isMain && (
											<span className="rounded-xs border border-slate-800 bg-slate-950 px-1 text-[9px] font-mono text-slate-400">MAIN</span>
										)}
									</span>
								</button>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
}
