import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent,
} from "react";
import { Check, Copy, Pencil, Play, RotateCcw, Sparkles, Terminal } from "./icons";
import type { QueryResult, SqlPreset } from "../types/telemetry";
import {
	getTokenClassName,
	prepareSummarizeSql,
	tokenizeSql,
} from "../utils/sqlHighlight";
import { CollapsiblePanel } from "./CollapsiblePanel";

type CockpitTab = "sql" | "results" | "summarize" | "schema" | "explain";

const TABS: ReadonlyArray<{ id: CockpitTab; label: string }> = [
	{ id: "sql", label: "Live SQL" },
	{ id: "results", label: "Results" },
	{ id: "summarize", label: "SUMMARIZE" },
	{ id: "schema", label: "Schema" },
	{ id: "explain", label: "EXPLAIN" },
];

const SCHEMA_SQL = `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'main' ORDER BY table_name, ordinal_position`;
const PAGE_SIZE = 200;

interface GlassCockpitProps {
	activeSql: string;
	executedSql: string | null;
	queryResult: QueryResult | null;
	exploratoryResult: QueryResult | null;
	exploratoryRevision: number;
	executionTimeMs: number | null;
	rowCount: number | null;
	featureBadge: string;
	accentColor: string;
	isCustomSql: boolean;
	sqlRevision: number;
	queryError: string | null;
	isQuerying: boolean;
	isOpen: boolean;
	sqlPresets?: SqlPreset[];
	onToggleOpen: () => void;
	onRunCustomSql: (sql: string) => void;
	onResetCustomSql: () => void;
	onExplain: (sql: string) => Promise<{ plan: string; executionTimeMs: number }>;
	onRunAuxQuery: (sql: string) => Promise<QueryResult>;
}

function formatTableCell(val: number | string | undefined): { text: string; numeric: boolean } {
	if (val === undefined || val === null) return { text: "—", numeric: false };
	if (typeof val === "number") {
		if (!Number.isFinite(val)) return { text: "NULL", numeric: false };
		const text = Number.isInteger(val) ? val.toLocaleString() : Number(val.toFixed(4)).toString();
		return { text, numeric: true };
	}
	return { text: val || "—", numeric: false };
}

function ResultsTable({
	result,
	emptyText,
	isLoading,
}: {
	result: QueryResult | null;
	emptyText: string;
	isLoading?: boolean;
}) {
	const [limit, setLimit] = useState(PAGE_SIZE);

	if (isLoading && !result) {
		return <div className="p-3 text-xs font-mono text-slate-400">Executing DuckDB query...</div>;
	}
	if (!result || result.columns.length === 0) {
		return <div className="p-3 text-xs font-mono text-slate-500">{emptyText}</div>;
	}

	const shown = Math.min(limit, result.rowCount);
	const rowIndices = Array.from({ length: shown }, (_, i) => i);

	return (
		<div className="flex flex-col min-h-0">
			<div className="overflow-auto">
				<table className="w-full border-collapse text-[11px] font-mono tabular-nums">
					<thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800">
						<tr>
							{result.columns.map((col) => (
								<th
									key={col}
									className="px-2.5 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-slate-400 whitespace-nowrap"
								>
									{col}
								</th>
							))}
						</tr>
					</thead>
					<tbody className="divide-y divide-slate-800/70">
						{rowIndices.map((rIdx) => (
							<tr key={rIdx} className="hover:bg-slate-900/70">
								{result.columns.map((col) => {
									const cell = formatTableCell(result.columnData[col]?.[rIdx]);
									return (
										<td
											key={col}
											className={`px-2.5 py-1 whitespace-nowrap ${
												cell.numeric ? "text-right text-slate-100" : "text-left text-slate-300"
											}`}
										>
											{cell.text}
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<div className="shrink-0 border-t border-slate-800/80 bg-slate-900/50 px-2.5 py-1 flex items-center justify-between text-[10px] font-mono text-slate-400">
				<span>
					Showing {shown.toLocaleString()} of {result.rowCount.toLocaleString()} rows · {result.executionTimeMs.toFixed(1)} ms
				</span>
				{shown < result.rowCount && (
					<button
						type="button"
						onClick={() => setLimit((n) => n + PAGE_SIZE)}
						className="rounded-xs border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-200 hover:bg-slate-800 cursor-pointer"
					>
						+{Math.min(PAGE_SIZE, result.rowCount - shown)} rows
					</button>
				)}
			</div>
		</div>
	);
}

export function GlassCockpit({
	activeSql,
	executedSql,
	queryResult,
	exploratoryResult,
	exploratoryRevision,
	executionTimeMs,
	rowCount,
	featureBadge,
	accentColor,
	isCustomSql,
	sqlRevision,
	queryError,
	isQuerying,
	isOpen,
	sqlPresets = [],
	onToggleOpen,
	onRunCustomSql,
	onResetCustomSql,
	onExplain,
	onRunAuxQuery,
}: GlassCockpitProps) {
	const [tabState, setTabState] = useState<{ tab: CockpitTab; rev: number }>({
		tab: "sql",
		rev: exploratoryRevision,
	});
	const [editingRevision, setEditingRevision] = useState<number | null>(null);
	const [draftSql, setDraftSql] = useState(activeSql);
	const [copied, setCopied] = useState(false);
	const timingBadgeRef = useRef<HTMLDivElement | null>(null);
	const copiedTimerRef = useRef<number | null>(null);

	const activeTab: CockpitTab =
		tabState.rev === exploratoryRevision
			? tabState.tab
			: exploratoryResult
				? "results"
				: tabState.tab;
	const setActiveTab = (tab: CockpitTab) => setTabState({ tab, rev: exploratoryRevision });
	const isEditing = editingRevision === sqlRevision;

	const [explainPlan, setExplainPlan] = useState("");
	const [explainTimeMs, setExplainTimeMs] = useState<number | null>(null);
	const [auxResult, setAuxResult] = useState<QueryResult | null>(null);
	const [auxError, setAuxError] = useState<string | null>(null);
	const [isAuxLoading, setIsAuxLoading] = useState(false);

	useEffect(() => () => {
		if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
	}, []);

	useEffect(() => {
		const el = timingBadgeRef.current;
		if (!el || executionTimeMs === null) return;
		el.classList.remove("timing-flash");
		void el.offsetWidth;
		el.classList.add("timing-flash");
	}, [executionTimeMs, executedSql]);

	// Lazy-load EXPLAIN, SUMMARIZE, or Schema when their respective tabs are active.
	useEffect(() => {
		if (!isOpen || !executedSql) return;
		if (activeTab !== "explain" && activeTab !== "summarize" && activeTab !== "schema") return;
		let cancelled = false;

		async function loadAux() {
			setIsAuxLoading(true);
			setAuxError(null);
			try {
				if (activeTab === "explain") {
					const res = await onExplain(activeSql);
					if (cancelled) return;
					setExplainPlan(res.plan);
					setExplainTimeMs(res.executionTimeMs);
				} else if (activeTab === "summarize") {
					const sumSql = prepareSummarizeSql(activeSql);
					const res = await onRunAuxQuery(sumSql);
					if (!cancelled) setAuxResult(res);
				} else if (activeTab === "schema") {
					const res = await onRunAuxQuery(SCHEMA_SQL);
					if (!cancelled) setAuxResult(res);
				}
			} catch (err) {
				if (!cancelled) {
					setAuxResult(null);
					setAuxError(err instanceof Error ? err.message : "Failed to inspect DuckDB metadata");
				}
			} finally {
				if (!cancelled) setIsAuxLoading(false);
			}
		}

		void loadAux();
		return () => { cancelled = true; };
	}, [isOpen, activeTab, activeSql, executedSql, onExplain, onRunAuxQuery]);

	const displaySql = executedSql ?? activeSql;
	const tokens = useMemo(() => tokenizeSql(displaySql), [displaySql]);

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(isEditing ? draftSql : displaySql);
			setCopied(true);
			if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
			copiedTimerRef.current = window.setTimeout(() => { setCopied(false); copiedTimerRef.current = null; }, 1400);
		} catch {
			// Clipboard unavailable
		}
	};

	const handleRunDraft = () => { if (draftSql.trim()) onRunCustomSql(draftSql); };
	const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); handleRunDraft(); }
	};

	const tableResult = exploratoryResult ?? queryResult;
	const visibleError = activeTab === "explain" || activeTab === "summarize" || activeTab === "schema" ? auxError : queryError;

	return (
		<CollapsiblePanel
			titleId="sql-section-title"
			eyebrow="SQL Engine"
			title="DuckDB Workbench"
			icon={Terminal}
			accentColor={accentColor}
			isOpen={isOpen}
			onToggleOpen={onToggleOpen}
			toggleLabel="SQL view"
			headerExtra={
				<>
					{isCustomSql && (
						<span className="shrink-0 inline-flex items-center rounded-xs border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.25 text-[9px] font-mono uppercase text-amber-600 dark:text-amber-300 leading-none">
							Custom
						</span>
					)}
					{exploratoryResult && (
						<span className="hidden sm:inline-flex items-center rounded-xs border border-sky-400/40 bg-sky-400/10 px-1.5 py-0.25 text-[9px] font-mono uppercase text-sky-600 dark:text-sky-300 leading-none">
							Tabular · Charts Live
						</span>
					)}
				</>
			}
			actions={
				<div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono tabular-nums">
					<span
						className="hidden xl:inline-flex items-center rounded-xs border px-1.5 py-0.5 truncate"
						style={{ borderColor: `${accentColor}40`, backgroundColor: `${accentColor}12`, color: accentColor }}
					>
						{featureBadge}
					</span>
					<div ref={timingBadgeRef} className="flex items-center gap-1 rounded-xs border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-slate-300">
						<span className="text-slate-500">EXEC</span>
						<span className="text-slate-100">
							{isQuerying ? "..." : executionTimeMs !== null ? `${executionTimeMs.toFixed(1)} ms` : "—"}
						</span>
					</div>
					<div className="hidden sm:flex items-center gap-1 rounded-xs border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-slate-400">
						<span className="text-slate-500">ROWS</span>
						<span className="text-slate-100">{rowCount !== null ? rowCount.toLocaleString() : "—"}</span>
					</div>
				</div>
			}
		>
			<div className="flex-1 min-h-0 flex flex-col bg-slate-950/60">
				<div className="min-h-9 py-1 shrink-0 border-b border-slate-800 px-3 flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-1" role="tablist">
						{TABS.map((tab) => (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={activeTab === tab.id}
								onClick={() => setActiveTab(tab.id)}
								className={`px-2 py-0.5 rounded-xs text-[10px] font-mono uppercase tracking-wider transition-colors cursor-pointer ${
									activeTab === tab.id
										? "bg-slate-800 text-slate-50 ring-1 ring-slate-700 font-semibold"
										: "text-slate-400 hover:text-slate-200"
								}`}
							>
								{tab.label}
							</button>
						))}
					</div>

					<div className="flex flex-wrap items-center gap-1.5">
						{sqlPresets.length > 0 && (
							<label className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
								<Sparkles className="h-3 w-3 text-slate-500 shrink-0" />
								<select
									aria-label="SQL Cookbook presets"
									value=""
									onChange={(e) => {
										const preset = sqlPresets.find((p) => p.id === e.target.value);
										if (!preset) return;
										setDraftSql(preset.sql);
										setEditingRevision(null);
										onRunCustomSql(preset.sql);
									}}
									className="rounded-xs border border-slate-700/80 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono text-slate-200 focus:border-sky-400/60 focus:outline-none cursor-pointer max-w-[10.5rem]"
								>
									<option value="">SQL Presets…</option>
									{sqlPresets.map((p) => (
										<option key={p.id} value={p.id}>
											[{p.badge}] {p.label}
										</option>
									))}
								</select>
							</label>
						)}

						{activeTab === "sql" && (
							<>
								{isEditing ? (
									<button
										type="button"
										onClick={handleRunDraft}
										className="inline-flex items-center gap-1 rounded-xs border border-sky-400/50 bg-sky-400/15 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-sky-300 hover:bg-sky-400/25 cursor-pointer"
									>
										<Play className="h-3 w-3" />
										<span>Run</span>
									</button>
								) : (
									<button
										type="button"
										onClick={() => { setDraftSql(displaySql); setEditingRevision(sqlRevision); }}
										className="inline-flex items-center gap-1 rounded-xs border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-200 hover:border-slate-700 hover:bg-slate-800 cursor-pointer"
									>
										<Pencil className="h-3 w-3" />
										<span>Edit</span>
									</button>
								)}
								{(isEditing || isCustomSql) && (
									<button
										type="button"
										onClick={() => { setEditingRevision(null); if (isCustomSql) onResetCustomSql(); }}
										className="inline-flex items-center gap-1 rounded-xs border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] font-mono uppercase text-slate-300 hover:text-slate-100 cursor-pointer"
									>
										<RotateCcw className="h-3 w-3" />
										<span>Reset</span>
									</button>
								)}
								<button
									type="button"
									onClick={handleCopy}
									title="Copy SQL"
									className="inline-flex items-center gap-1 rounded-xs border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] font-mono uppercase text-slate-300 hover:text-slate-100 cursor-pointer"
								>
									{copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
									<span>{copied ? "Copied" : "Copy"}</span>
								</button>
							</>
						)}

						{activeTab === "explain" && explainTimeMs !== null && !isAuxLoading && (
							<span className="text-[10px] font-mono tabular-nums text-slate-400">
								{explainTimeMs.toFixed(1)} ms
							</span>
						)}
					</div>
				</div>

				{visibleError && (
					<div className="shrink-0 border-b border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[11px] font-mono text-rose-600 dark:text-rose-200 break-words">
						{visibleError}
					</div>
				)}

				<div className="flex-1 min-h-0 overflow-auto">
					{activeTab === "sql" ? (
						<div className="p-3 h-full">
							{isEditing ? (
								<textarea
									value={draftSql}
									onChange={(e) => setDraftSql(e.target.value)}
									onKeyDown={handleTextareaKeyDown}
									spellCheck={false}
									aria-label="Custom DuckDB SQL editor"
									className="h-full min-h-[100px] w-full resize-none rounded-xs border border-slate-800 bg-slate-950 p-2.5 font-mono text-xs leading-relaxed text-slate-100 focus:border-sky-400/60 focus:outline-none"
								/>
							) : (
								<pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
									{tokens.map((tok, idx) => (
										<span key={idx} className={getTokenClassName(tok.type)}>{tok.text}</span>
									))}
								</pre>
							)}
						</div>
					) : activeTab === "results" ? (
						<ResultsTable
							key={tableResult?.sql ?? "empty"}
							result={tableResult}
							emptyText="Run a query to inspect rows."
							isLoading={isQuerying}
						/>
					) : activeTab === "summarize" ? (
						<ResultsTable
							key={`sum-${auxResult?.sql ?? ""}`}
							result={auxResult}
							emptyText="Select a relational query to compute DuckDB SUMMARIZE statistics."
							isLoading={isAuxLoading}
						/>
					) : activeTab === "schema" ? (
						<ResultsTable
							key={`sch-${auxResult?.sql ?? ""}`}
							result={auxResult}
							emptyText="No in-memory tables initialized yet."
							isLoading={isAuxLoading}
						/>
					) : (
						<pre className="p-3 font-mono text-[11px] leading-relaxed text-slate-300 whitespace-pre">
							{isAuxLoading && !explainPlan ? "Running EXPLAIN..." : explainPlan || "No plan available."}
						</pre>
					)}
				</div>
			</div>
		</CollapsiblePanel>
	);
}
