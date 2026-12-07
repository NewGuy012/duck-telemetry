import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent,
} from "react";
import { Check, Copy, Pencil, Play, RotateCcw, Terminal } from "lucide-react";
import { getTokenClassName, tokenizeSql } from "../utils/sqlHighlight";
import { CollapsiblePanel } from "./CollapsiblePanel";

type CockpitTab = "sql" | "explain";

const TABS: ReadonlyArray<{ id: CockpitTab; label: string }> = [
	{ id: "sql", label: "Live SQL" },
	{ id: "explain", label: "EXPLAIN Plan" },
];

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
	const copiedTimerRef = useRef<number | null>(null);

	const isEditing = editingRevision === sqlRevision;

	const [explainPlan, setExplainPlan] = useState("");
	const [explainTimeMs, setExplainTimeMs] = useState<number | null>(null);
	const [explainError, setExplainError] = useState<string | null>(null);
	const [isExplaining, setIsExplaining] = useState(false);

	useEffect(() => {
		return () => {
			if (copiedTimerRef.current !== null) {
				window.clearTimeout(copiedTimerRef.current);
			}
		};
	}, []);

	// Flash execution timing badge when query timing updates.
	useEffect(() => {
		const el = timingBadgeRef.current;
		if (!el || executionTimeMs === null) return;
		el.classList.remove("timing-flash");
		void el.offsetWidth;
		el.classList.add("timing-flash");
	}, [executionTimeMs, executedSql]);

	// Refresh EXPLAIN once cartridge tables are initialized (executedSql present).
	useEffect(() => {
		if (!isOpen || activeTab !== "explain" || !executedSql || !activeSql.trim()) {
			return;
		}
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
				if (!cancelled) setIsExplaining(false);
			}
		}

		void runExplain();
		return () => {
			cancelled = true;
		};
	}, [isOpen, activeTab, activeSql, executedSql, onExplain]);

	const displaySql = executedSql ?? activeSql;
	const tokens = useMemo(() => tokenizeSql(displaySql), [displaySql]);

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(isEditing ? draftSql : displaySql);
			setCopied(true);
			if (copiedTimerRef.current !== null) {
				window.clearTimeout(copiedTimerRef.current);
			}
			copiedTimerRef.current = window.setTimeout(() => {
				setCopied(false);
				copiedTimerRef.current = null;
			}, 1400);
		} catch {
			// Clipboard API unavailable in restricted contexts.
		}
	};

	const handleRunDraft = () => {
		if (draftSql.trim()) onRunCustomSql(draftSql);
	};

	const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
			e.preventDefault();
			handleRunDraft();
		}
	};

	return (
		<CollapsiblePanel
			titleId="sql-section-title"
			eyebrow="SQL View"
			title="DuckDB SQL & EXPLAIN"
			icon={Terminal}
			accentColor={accentColor}
			isOpen={isOpen}
			onToggleOpen={onToggleOpen}
			toggleLabel="SQL view"
			headerExtra={
				isCustomSql && (
					<span className="shrink-0 inline-flex items-center rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.25 text-[9px] font-mono text-amber-700 dark:text-amber-300 leading-none">
						Custom
					</span>
				)
			}
			actions={
				<div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums">
					<span
						className="hidden xl:inline-flex items-center rounded border px-1.5 py-0.5 truncate"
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
					<div className="hidden sm:flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-slate-400">
						<span className="text-slate-500">Rows</span>
						<span className="text-slate-100">
							{rowCount !== null ? rowCount.toLocaleString() : "—"}
						</span>
					</div>
				</div>
			}
		>
			<div className="flex-1 min-h-0 flex flex-col bg-slate-950/40">
				<div className="min-h-9 py-1 shrink-0 border-b border-slate-800/80 px-3.5 flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-1" role="tablist">
						{TABS.map((tab) => (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={activeTab === tab.id}
								onClick={() => setActiveTab(tab.id)}
								className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
									activeTab === tab.id
										? "bg-slate-800 text-slate-100 ring-1 ring-slate-700/80"
										: "text-slate-400 hover:text-slate-200"
								}`}
							>
								{tab.label}
							</button>
						))}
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
										className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-700 dark:text-cyan-200 hover:bg-cyan-500/25 transition-colors cursor-pointer"
									>
										<Play className="h-3 w-3" />
										Run Query
									</button>
								</>
							) : (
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
							)}

							{(isEditing || isCustomSql) && (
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
							)}

							<button
								type="button"
								onClick={handleCopy}
								title="Copy SQL"
								className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:text-slate-100 transition-colors cursor-pointer"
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

				{(queryError || (activeTab === "explain" && explainError)) && (
					<div className="shrink-0 border-b border-rose-500/30 bg-rose-500/10 dark:bg-rose-950/40 px-4 py-1.5 text-[11px] font-mono text-rose-700 dark:text-rose-200 break-words">
						{activeTab === "explain" && explainError ? explainError : queryError}
					</div>
				)}

				<div className="flex-1 min-h-0 overflow-auto p-3">
					{activeTab === "sql" ? (
						isEditing ? (
							<textarea
								value={draftSql}
								onChange={(e) => setDraftSql(e.target.value)}
								onKeyDown={handleTextareaKeyDown}
								spellCheck={false}
								aria-label="Custom DuckDB SQL editor"
								className="h-full min-h-[100px] w-full resize-none rounded-lg border border-slate-800 bg-slate-950/90 p-2.5 font-mono text-xs leading-relaxed text-slate-100 focus:border-cyan-500/60 focus:outline-none"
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
		</CollapsiblePanel>
	);
}
