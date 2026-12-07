import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent,
} from "react";
import {
	Check,
	ChevronDown,
	Copy,
	Pencil,
	Play,
	RotateCcw,
	Terminal,
} from "lucide-react";
import { getTokenClassName, tokenizeSql } from "../utils/sqlHighlight";

type CockpitTab = "sql" | "explain";

interface GlassCockpitProps {
	activeSql: string;
	executedSql: string | null;
	executionTimeMs: number | null;
	rowCount: number | null;
	featureBadge: string;
	accentColor: string;
	isCustomSql: boolean;
	sqlRevision: number;
	queryError: string | null;
	isQuerying: boolean;
	isOpen: boolean;
	onToggleOpen: () => void;
	onRunCustomSql: (sql: string) => void;
	onResetCustomSql: () => void;
	onExplain: (
		sql: string,
	) => Promise<{ plan: string; executionTimeMs: number }>;
}

export function GlassCockpit({
	activeSql,
	executedSql,
	executionTimeMs,
	rowCount,
	featureBadge,
	accentColor,
	isCustomSql,
	sqlRevision,
	queryError,
	isQuerying,
	isOpen,
	onToggleOpen,
	onRunCustomSql,
	onResetCustomSql,
	onExplain,
}: GlassCockpitProps) {
	const [activeTab, setActiveTab] = useState<CockpitTab>("sql");
	const [editingRevision, setEditingRevision] = useState<number | null>(null);
	const [draftSql, setDraftSql] = useState(activeSql);
	const [copied, setCopied] = useState(false);
	const timingBadgeRef = useRef<HTMLDivElement | null>(null);

	const isEditing = editingRevision === sqlRevision;

	const [explainPlan, setExplainPlan] = useState<string>("");
	const [explainTimeMs, setExplainTimeMs] = useState<number | null>(null);
	const [explainError, setExplainError] = useState<string | null>(null);
	const [isExplaining, setIsExplaining] = useState(false);

	// Trigger CSS flash directly on DOM element when execution timing updates
	useEffect(() => {
		const el = timingBadgeRef.current;
		if (!el || executionTimeMs === null) return;
		el.classList.remove("timing-flash");
		void el.offsetWidth;
		el.classList.add("timing-flash");
	}, [executionTimeMs, executedSql]);

	// Automatically refresh EXPLAIN plan while EXPLAIN tab is open
	useEffect(() => {
		if (!isOpen || activeTab !== "explain" || !activeSql.trim()) return;
		let cancelled = false;

		async function runExplain() {
			setIsExplaining(true);
			setExplainError(null);
			try {
				const res = await onExplain(activeSql);
				if (cancelled) return;
				setExplainPlan(res.plan);
				setExplainTimeMs(res.executionTimeMs);
			} catch (err) {
				if (cancelled) return;
				setExplainError(
					err instanceof Error ? err.message : "Failed to run EXPLAIN",
				);
			} finally {
				if (!cancelled) {
					setIsExplaining(false);
				}
			}
		}

		void runExplain();
		return () => {
			cancelled = true;
		};
	}, [isOpen, activeTab, activeSql, onExplain]);

	const displaySql = executedSql ?? activeSql;
	const tokens = useMemo(() => tokenizeSql(displaySql), [displaySql]);

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(isEditing ? draftSql : displaySql);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1400);
		} catch {
			// Clipboard API unavailable in restricted contexts
		}
	};

	const handleRunDraft = () => {
		if (!draftSql.trim()) return;
		onRunCustomSql(draftSql);
	};

	const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
			e.preventDefault();
			handleRunDraft();
		}
	};

	return (
		<div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-800/90 bg-slate-900/45 overflow-hidden">
			{/* Section Header */}
			<div className="shrink-0 border-b border-slate-800/80 bg-slate-900/60 px-4 py-2.5 flex flex-col gap-1.5 select-none">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2.5 min-w-0">
						<div
							className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
							style={{
								borderColor: `${accentColor}35`,
								backgroundColor: `${accentColor}12`,
								color: accentColor,
							}}
						>
							<Terminal className="h-3.5 w-3.5" />
						</div>
						<div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
							<span
								className="text-[10px] font-semibold uppercase tracking-wider shrink-0"
								style={{ color: accentColor }}
							>
								SQL View
							</span>
							<h2
								id="sql-section-title"
								className="text-xs sm:text-sm font-semibold text-slate-100 truncate"
							>
								DuckDB SQL Query & Execution Plan
							</h2>
							{isCustomSql && (
								<span className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
									Custom SQL
								</span>
							)}
						</div>
					</div>

					<button
						type="button"
						onClick={onToggleOpen}
						aria-expanded={isOpen}
						aria-label={isOpen ? "Collapse SQL view" : "Expand SQL view"}
						className="shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950/80 px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
					>
						<span>{isOpen ? "Hide" : "Show"}</span>
						<ChevronDown
							className={`h-3.5 w-3.5 transition-transform duration-150 ${
								isOpen ? "rotate-180" : ""
							}`}
						/>
					</button>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-2 pl-9.5 min-w-0">
					<p className="text-[11px] text-slate-400 truncate">
						Live query executed in-browser — inspect, edit, or view physical
						EXPLAIN plan
					</p>

					<div className="flex items-center gap-2 text-[10px] font-mono tabular-nums shrink-0">
						<span
							className="hidden sm:inline-flex items-center rounded border px-1.5 py-0.5 truncate"
							style={{
								borderColor: `${accentColor}40`,
								backgroundColor: `${accentColor}14`,
								color: accentColor,
							}}
						>
							{featureBadge}
						</span>
						<div
							ref={timingBadgeRef}
							className="flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-slate-300"
						>
							<span className="text-slate-500">Exec</span>
							<span className="text-slate-100">
								{isQuerying
									? "..."
									: executionTimeMs !== null
										? `${executionTimeMs.toFixed(1)} ms`
										: "—"}
							</span>
						</div>
						<div className="flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-slate-400">
							<span className="text-slate-500">Rows</span>
							<span className="text-slate-100">
								{rowCount !== null ? rowCount.toLocaleString() : "—"}
							</span>
						</div>
					</div>
				</div>
			</div>

			{/* Collapsible Body */}
			{isOpen && (
				<div className="flex-1 min-h-0 flex flex-col bg-slate-950/40">
					{/* Tab & Action Bar */}
					<div className="h-10 shrink-0 border-b border-slate-800/80 px-3.5 flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-1" role="tablist">
							<button
								type="button"
								role="tab"
								aria-selected={activeTab === "sql"}
								onClick={() => setActiveTab("sql")}
								className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
									activeTab === "sql"
										? "bg-slate-800 text-slate-100 ring-1 ring-slate-700/80"
										: "text-slate-400 hover:text-slate-200"
								}`}
							>
								Live SQL
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={activeTab === "explain"}
								onClick={() => setActiveTab("explain")}
								className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
									activeTab === "explain"
										? "bg-slate-800 text-slate-100 ring-1 ring-slate-700/80"
										: "text-slate-400 hover:text-slate-200"
								}`}
							>
								EXPLAIN Plan
							</button>
						</div>

						{activeTab === "sql" ? (
							<div className="flex items-center gap-2">
								{isEditing ? (
									<>
										<span className="hidden xl:inline text-[10px] font-mono text-slate-500">
											Cmd/Ctrl+Enter to run
										</span>
										<button
											type="button"
											onClick={handleRunDraft}
											className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/25 transition-colors cursor-pointer"
										>
											<Play className="h-3 w-3" />
											Run Query
										</button>
										<button
											type="button"
											onClick={() => {
												setEditingRevision(null);
												if (isCustomSql) onResetCustomSql();
											}}
											className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:text-slate-100 transition-colors cursor-pointer"
										>
											<RotateCcw className="h-3 w-3" />
											Reset
										</button>
									</>
								) : (
									<>
										{isCustomSql && (
											<button
												type="button"
												onClick={onResetCustomSql}
												className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:text-slate-100 transition-colors cursor-pointer"
											>
												<RotateCcw className="h-3 w-3" />
												Reset
											</button>
										)}
										<button
											type="button"
											onClick={() => {
												setDraftSql(displaySql);
												setEditingRevision(sqlRevision);
											}}
											className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-slate-700 hover:bg-slate-800 transition-colors cursor-pointer"
										>
											<Pencil className="h-3 w-3" />
											Edit SQL
										</button>
									</>
								)}

								<button
									type="button"
									onClick={handleCopy}
									className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:text-slate-100 transition-colors cursor-pointer"
									title="Copy SQL"
								>
									{copied ? (
										<Check className="h-3 w-3 text-emerald-400" />
									) : (
										<Copy className="h-3 w-3" />
									)}
									<span>{copied ? "Copied" : "Copy"}</span>
								</button>
							</div>
						) : (
							<div className="text-[11px] font-mono tabular-nums text-slate-400">
								{isExplaining
									? "Inspecting plan..."
									: explainTimeMs !== null
										? `Plan generated in ${explainTimeMs.toFixed(1)} ms`
										: ""}
							</div>
						)}
					</div>

					{/* Inline Error Banner */}
					{(queryError || (activeTab === "explain" && explainError)) && (
						<div className="shrink-0 border-b border-rose-500/30 bg-rose-950/40 px-4 py-1.5 text-[11px] font-mono text-rose-200 truncate">
							{activeTab === "explain" && explainError
								? explainError
								: queryError}
						</div>
					)}

					{/* Tab Content */}
					<div className="flex-1 min-h-0 overflow-auto p-3.5">
						{activeTab === "sql" ? (
							isEditing ? (
								<textarea
									value={draftSql}
									onChange={(e) => setDraftSql(e.target.value)}
									onKeyDown={handleTextareaKeyDown}
									spellCheck={false}
									aria-label="Custom DuckDB SQL editor"
									className="h-full min-h-[160px] w-full resize-none rounded-lg border border-slate-800 bg-slate-950/90 p-3 font-mono text-xs leading-relaxed text-slate-100 focus:border-cyan-500/60 focus:outline-none"
								/>
							) : (
								<pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
									{tokens.map((tok, idx) => (
										<span key={idx} className={getTokenClassName(tok.type)}>
											{tok.text}
										</span>
									))}
								</pre>
							)
						) : (
							<pre className="font-mono text-[11px] leading-relaxed text-slate-300 whitespace-pre">
								{isExplaining && !explainPlan
									? "Running EXPLAIN..."
									: explainPlan || "No plan available."}
							</pre>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
