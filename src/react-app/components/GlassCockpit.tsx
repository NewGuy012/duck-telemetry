import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent,
} from "react";
import {
	Check,
	ChevronUp,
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
	queryError: string | null;
	isQuerying: boolean;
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
	queryError,
	isQuerying,
	onRunCustomSql,
	onResetCustomSql,
	onExplain,
}: GlassCockpitProps) {
	const [isOpen, setIsOpen] = useState(false);
	const [activeTab, setActiveTab] = useState<CockpitTab>("sql");
	const [isEditing, setIsEditing] = useState(false);
	const [draftSql, setDraftSql] = useState(activeSql);
	const [copied, setCopied] = useState(false);
	const timingBadgeRef = useRef<HTMLDivElement | null>(null);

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
		<footer className="shrink-0 border-t border-slate-800/80 bg-slate-950 flex flex-col">
			{/* Always-Visible 38px Telemetry Strip */}
			<div className="h-9.5 px-4 flex items-center justify-between gap-4 select-none">
				<button
					type="button"
					onClick={() => setIsOpen((o) => !o)}
					className="inline-flex items-center gap-2.5 text-xs text-slate-300 hover:text-slate-100 transition-colors cursor-pointer min-w-0"
				>
					<Terminal className="h-3.5 w-3.5 text-slate-500 shrink-0" />
					<span className="font-medium tracking-wide">Glass Cockpit</span>
					<span
						className="hidden sm:inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-mono truncate"
						style={{
							borderColor: `${accentColor}40`,
							backgroundColor: `${accentColor}14`,
							color: accentColor,
						}}
					>
						{featureBadge}
					</span>
					{isCustomSql && (
						<span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
							Custom SQL
						</span>
					)}
				</button>

				<div className="flex items-center gap-4 text-[11px] font-mono tabular-nums">
					<div
						ref={timingBadgeRef}
						className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-slate-300"
					>
						<span className="text-slate-500">Exec</span>
						<span>
							{isQuerying
								? "..."
								: executionTimeMs !== null
									? `${executionTimeMs.toFixed(1)} ms`
									: "—"}
						</span>
					</div>

					<div className="hidden xs:flex sm:flex items-center gap-1.5 text-slate-400">
						<span className="text-slate-500">Rows</span>
						<span className="text-slate-200">
							{rowCount !== null ? rowCount.toLocaleString() : "—"}
						</span>
					</div>

					<button
						type="button"
						onClick={() => setIsOpen((o) => !o)}
						aria-label={isOpen ? "Collapse SQL drawer" : "Expand SQL drawer"}
						className="p-1 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
					>
						<ChevronUp
							className={`h-3.5 w-3.5 transition-transform duration-150 ${
								isOpen ? "rotate-180" : ""
							}`}
						/>
					</button>
				</div>
			</div>

			{/* Collapsible Drawer Body */}
			{isOpen && (
				<div className="h-52 border-t border-slate-800/80 bg-slate-900/30 flex flex-col">
					{/* Drawer Tab & Action Bar */}
					<div className="h-9 shrink-0 border-b border-slate-800/80 px-4 flex items-center justify-between gap-3">
						<div className="flex items-center gap-1">
							<button
								type="button"
								onClick={() => setActiveTab("sql")}
								className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
									activeTab === "sql"
										? "bg-slate-800 text-slate-100"
										: "text-slate-400 hover:text-slate-200"
								}`}
							>
								Live SQL
							</button>
							<button
								type="button"
								onClick={() => setActiveTab("explain")}
								className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
									activeTab === "explain"
										? "bg-slate-800 text-slate-100"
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
										<span className="hidden md:inline text-[10px] font-mono text-slate-500">
											Cmd/Ctrl+Enter to run
										</span>
										<button
											type="button"
											onClick={handleRunDraft}
											className="inline-flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/25 transition-colors cursor-pointer"
										>
											<Play className="h-3 w-3" />
											Run Query
										</button>
										<button
											type="button"
											onClick={() => {
												setIsEditing(false);
												if (isCustomSql) onResetCustomSql();
											}}
											className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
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
												className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
											>
												<RotateCcw className="h-3 w-3" />
												Reset
											</button>
										)}
										<button
											type="button"
											onClick={() => {
												setDraftSql(displaySql);
												setIsEditing(true);
											}}
											className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
										>
											<Pencil className="h-3 w-3" />
											Custom SQL
										</button>
									</>
								)}

								<button
									type="button"
									onClick={handleCopy}
									className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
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
							<div className="text-[11px] font-mono tabular-nums text-slate-500">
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
									className="h-full w-full resize-none rounded border border-slate-800 bg-slate-950/90 p-3 font-mono text-xs leading-relaxed text-slate-200 focus:border-slate-600 focus:outline-none"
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
		</footer>
	);
}
