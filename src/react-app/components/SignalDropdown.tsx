import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ListFilter } from "lucide-react";
import type { TraceDef } from "../types/telemetry";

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
	const rootRef = useRef<HTMLDivElement | null>(null);
	const selectedSet = new Set(selectedColumns);

	useEffect(() => {
		if (!isOpen) return;

		const handlePointerDown = (e: PointerEvent) => {
			if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
				setIsOpen(false);
			}
		};

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setIsOpen(false);
			}
		};

		document.addEventListener("pointerdown", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("pointerdown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isOpen]);

	const visibleCount = traces.filter((t) => selectedSet.has(t.column)).length;

	return (
		<div ref={rootRef} className="relative">
			<button
				type="button"
				onClick={() => setIsOpen((o) => !o)}
				aria-haspopup="menu"
				aria-expanded={isOpen}
				className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/90 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-slate-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
			>
				<ListFilter className="h-3.5 w-3.5 text-slate-400" />
				<span>Signals</span>
				<span
					className="rounded px-1.5 py-0.25 text-[10px] font-mono tabular-nums"
					style={{
						backgroundColor: `${accentColor}1c`,
						color: accentColor,
					}}
				>
					{visibleCount}/{traces.length}
				</span>
				<ChevronDown
					className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 ${
						isOpen ? "rotate-180" : ""
					}`}
				/>
			</button>

			{isOpen && (
				<div
					role="menu"
					aria-label="Select telemetry signals"
					className="absolute right-0 mt-1.5 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-700/90 bg-slate-950/95 backdrop-blur-md shadow-2xl z-40 overflow-hidden"
				>
					<div className="border-b border-slate-800 px-3 py-2 flex items-center justify-between gap-2 bg-slate-900/70">
						<span className="text-[11px] font-semibold text-slate-200">
							Select Signals
						</span>
						<div className="flex items-center gap-1.5">
							<button
								type="button"
								onClick={onSelectDefaults}
								className="rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
							>
								Main Only
							</button>
							<button
								type="button"
								onClick={onSelectAll}
								className="rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
							>
								All ({traces.length})
							</button>
						</div>
					</div>

					<div className="max-h-72 overflow-y-auto p-1.5 flex flex-col gap-0.5">
						{traces.map((trace) => {
							const checked = selectedSet.has(trace.column);
							const isMain = trace.defaultVisible !== false;
							const inQuery =
								!availableColumns || availableColumns.has(trace.column);

							return (
								<button
									key={trace.column}
									type="button"
									role="menuitemcheckbox"
									aria-checked={checked}
									onClick={() => onToggleColumn(trace.column)}
									className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
										checked
											? "bg-slate-900/90 text-slate-100 hover:bg-slate-800/80"
											: "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200"
									}`}
								>
									<span className="flex items-center gap-2 min-w-0">
										<span
											className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
												checked
													? "border-cyan-500/70 bg-cyan-500/20 text-cyan-700 dark:text-cyan-300"
													: "border-slate-700 bg-slate-950 text-transparent"
											}`}
										>
											<Check className="h-3 w-3" />
										</span>
										<span
											className="h-2 w-2 rounded-full shrink-0"
											style={{ backgroundColor: trace.color }}
										/>
										<span className="truncate font-medium">{trace.label}</span>
										{trace.unit && (
											<span className="text-[10px] font-mono text-slate-500 shrink-0">
												({trace.unit})
											</span>
										)}
									</span>

									<span className="flex items-center gap-1 shrink-0">
										{!inQuery && (
											<span className="rounded border border-amber-500/30 bg-amber-500/10 px-1 py-0.25 text-[9px] font-mono text-amber-700 dark:text-amber-300">
												missing
											</span>
										)}
										{isMain && (
											<span className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.25 text-[9px] font-mono text-slate-400">
												Main
											</span>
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
