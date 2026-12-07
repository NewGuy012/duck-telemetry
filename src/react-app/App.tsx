import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDuckDB } from "./db/useDuckDB";
import { AlertsModal } from "./components/AlertsModal";
import { ControlBar } from "./components/ControlBar";
import { EngineersAnalysis, type AnalysisScope } from "./components/EngineersAnalysis";
import { GlassCockpit } from "./components/GlassCockpit";
import { PlaybackBar, type PlaybackBarHandle } from "./components/PlaybackBar";
import { SpatialCanvas, type SpatialCanvasHandle } from "./components/SpatialCanvas";
import { StackedTraces, type StackedTracesHandle } from "./components/StackedTraces";
import { WorkbenchFooter } from "./components/WorkbenchFooter";
import { WorkbenchHeader, type DomainTabItem } from "./components/WorkbenchHeader";
import { WorkbenchModal } from "./components/WorkbenchModal";
import { CARTRIDGES, getCartridgeById } from "./cartridges";
import {
	analyzeCartridgeAlerts,
	analyzeCartridgeSession,
	getDefaultParams,
} from "./cartridges/analysisHelpers";
import { COLORMAP_OPTIONS, type ColormapPreset } from "./utils/colorScales";
import {
	buildPlaybackTimeline,
	findPlaybackIndexAtTime,
	getElapsedForIndex,
	type PlaybackSpeed,
} from "./utils/playback";
import {
	clamp,
	FULL_SLICE,
	getAxisBounds,
	isSliceActive,
	rangeToSliceWindow,
	sliceWindowToRange,
	type SliceWindow,
} from "./utils/slice";
import {
	getStatementKind,
	isReadOnlyStatement,
	READ_ONLY_SQL_ERROR,
} from "./utils/sqlHighlight";
import {
	DEFAULT_WORKBENCH_SETTINGS,
	type DomainConfig,
	type DomainId,
	type QueryResult,
	type SpatialColorOption,
	type TelemetryAlert,
	type ThemeMode,
	type TraceDef,
	type WorkbenchSettings,
} from "./types/telemetry";

type PanelKey = "controls" | "spatial" | "analysis" | "traces" | "sql";
type ActiveModal = "info" | "alerts" | null;

const INITIAL_PANELS: Record<PanelKey, boolean> = {
	controls: false,
	spatial: true,
	analysis: true,
	traces: true,
	sql: true,
};

const SETTINGS_STORAGE_KEY = "telemetrysql-settings-v1";
const VALID_COLORMAPS = new Set<ColormapPreset>(COLORMAP_OPTIONS.map((c) => c.id));
const DERIVED_PALETTE = ["#38bdf8", "#a855f7", "#34d399", "#f59e0b", "#fb7185", "#22d3ee"] as const;
const NON_CHART_KINDS = new Set(["SUMMARIZE", "DESCRIBE", "DESC", "SHOW", "EXPLAIN", "PIVOT", "UNPIVOT"]);

function loadSavedSettings(): WorkbenchSettings {
	try {
		const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
		if (!raw) return DEFAULT_WORKBENCH_SETTINGS;
		const parsed = JSON.parse(raw) as Partial<WorkbenchSettings> | null;
		if (!parsed || typeof parsed !== "object") return DEFAULT_WORKBENCH_SETTINGS;
		return {
			theme: parsed.theme === "light" ? "light" : "dark",
			fontSize: parsed.fontSize === "sm" || parsed.fontSize === "lg" ? parsed.fontSize : "md",
			colormap: parsed.colormap && VALID_COLORMAPS.has(parsed.colormap) ? parsed.colormap : DEFAULT_WORKBENCH_SETTINGS.colormap,
		};
	} catch {
		return DEFAULT_WORKBENCH_SETTINGS;
	}
}

function getThemeAccent(hex: string, theme: ThemeMode): string {
	if (theme === "dark" || !/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
	const scale = (s: string) => Math.round(Number.parseInt(s, 16) * 0.65).toString(16).padStart(2, "0");
	return `#${scale(hex.slice(1, 3))}${scale(hex.slice(3, 5))}${scale(hex.slice(5, 7))}`;
}

const getDefaultSignalColumns = (traces: TraceDef[]): string[] =>
	traces.filter((t) => t.defaultVisible !== false).map((t) => t.column);

function createInitialSignalSelection(): Record<DomainId, string[]> {
	const out = {} as Record<DomainId, string[]>;
	for (const c of CARTRIDGES) out[c.id] = getDefaultSignalColumns(c.traces);
	return out;
}

function isChartCompatible(res: QueryResult, xColumn: string, sql: string): boolean {
	if (res.rowCount < 2 || !res.columnData[xColumn]) return false;
	try {
		return !NON_CHART_KINDS.has(getStatementKind(sql));
	} catch {
		return false;
	}
}

/** Auto-detect newly computed numeric columns from custom SQL so users can plot them immediately. */
function deriveCustomTraces(result: QueryResult | null, cartridge: DomainConfig): TraceDef[] {
	if (!result) return [];
	const known = new Set<string>([
		cartridge.xColumn,
		cartridge.spatial.xColumn,
		cartridge.spatial.yColumn,
		...(cartridge.spatial.flagColumn ? [cartridge.spatial.flagColumn] : []),
		...(cartridge.regime ? [cartridge.regime.column] : []),
		...(cartridge.playbackTimeColumn ? [cartridge.playbackTimeColumn] : []),
		...cartridge.traces.map((t) => t.column),
	]);
	const derived: TraceDef[] = [];
	for (const col of result.columns) {
		if (known.has(col) || col.startsWith("is_")) continue;
		const arr = result.columnData[col];
		if (!(arr instanceof Float64Array)) continue;
		derived.push({
			column: col,
			label: col.replace(/_/g, " "),
			unit: "",
			color: DERIVED_PALETTE[derived.length % DERIVED_PALETTE.length],
			defaultVisible: true,
			isDerived: true,
		});
	}
	return derived;
}

const getColumnClass = (open: boolean, twoCol: boolean, ctrlOpen: boolean): string =>
	!open
		? "shrink-0 flex flex-col gap-3.5 min-w-0"
		: `flex flex-col gap-3.5 min-w-0 ${
				twoCol
					? ctrlOpen ? "md:h-[max(920px,calc(100vh-14.5rem))]" : "md:h-[max(920px,calc(100vh-11.5rem))]"
					: ctrlOpen ? "flex-1 md:flex-none md:h-[max(920px,calc(100vh-19rem))]" : "flex-1 md:flex-none md:h-[max(920px,calc(100vh-16rem))]"
			}`;

const getSectionClass = (slot: "top" | "bottom", open: boolean, partnerOpen: boolean): string =>
	!open
		? "shrink-0 flex flex-col min-w-0"
		: slot === "top"
			? partnerOpen
				? "flex flex-col h-[460px] sm:h-[500px] md:h-auto md:flex-[3] md:min-h-[520px] min-w-0"
				: "flex-1 flex flex-col h-[520px] md:h-auto md:min-h-[560px] min-w-0"
			: partnerOpen
				? "flex flex-col h-[320px] sm:h-[340px] md:h-auto md:flex-[2] md:min-h-[340px] min-w-0"
				: "flex-1 flex flex-col min-h-[360px] md:h-auto md:min-h-[400px] min-w-0";

export default function App() {
	const { status, version, versionTimingMs, initError, ensureCartridgeInit, executeQuery, explainQuery } = useDuckDB();

	const [activeDomainId, setActiveDomainId] = useState<DomainId>("orbital");
	const activeCartridge = useMemo(() => getCartridgeById(activeDomainId), [activeDomainId]);

	const [params, setParams] = useState<Record<string, number>>(() => getDefaultParams(activeCartridge.controls));
	const [selectedSignalsByDomain, setSelectedSignalsByDomain] = useState<Record<DomainId, string[]>>(createInitialSignalSelection);
	const [sliceWindow, setSliceWindow] = useState<SliceWindow>(FULL_SLICE);

	const [customSql, setCustomSql] = useState<string | null>(null);
	const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
	const [exploratoryResult, setExploratoryResult] = useState<QueryResult | null>(null);
	const [exploratoryRevision, setExploratoryRevision] = useState(0);
	const [queryError, setQueryError] = useState<string | null>(null);
	const [isQuerying, setIsQuerying] = useState(false);
	const [panels, setPanels] = useState<Record<PanelKey, boolean>>(INITIAL_PANELS);
	const [sqlRevision, setSqlRevision] = useState(0);
	const [activeModal, setActiveModal] = useState<ActiveModal>(null);
	const [settings, setSettings] = useState<WorkbenchSettings>(loadSavedSettings);
	const [isPlaying, setIsPlaying] = useState(false);
	const [hasActiveCursor, setHasActiveCursor] = useState(false);
	const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(10);
	const [loopPlayback, setLoopPlayback] = useState(false);
	const [analysisScope, setAnalysisScope] = useState<AnalysisScope>("slice");

	useEffect(() => {
		const root = document.documentElement;
		root.classList.toggle("dark", settings.theme === "dark");
		root.classList.toggle("light", settings.theme === "light");
		root.style.fontSize = settings.fontSize === "sm" ? "14px" : settings.fontSize === "lg" ? "18px" : "16px";
		try {
			window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
		} catch {
			// Ignore private browsing storage errors.
		}
	}, [settings]);

	const requestIdRef = useRef(0);
	const spatialRef = useRef<SpatialCanvasHandle | null>(null);
	const tracesRef = useRef<StackedTracesHandle | null>(null);
	const playbackBarRef = useRef<PlaybackBarHandle | null>(null);
	const playbackElapsedRef = useRef(0);
	const playbackIndexRef = useRef<number | null>(null);
	const playbackRef = useRef({ speed: playbackSpeed, loop: loopPlayback, isPlaying, hasActiveCursor });

	useEffect(() => {
		playbackRef.current = { speed: playbackSpeed, loop: loopPlayback, isPlaying, hasActiveCursor };
	}, [playbackSpeed, loopPlayback, isPlaying, hasActiveCursor]);

	const syncPlayhead = useCallback((idx: number | null, elapsed: number) => {
		playbackIndexRef.current = idx;
		playbackElapsedRef.current = elapsed;
		spatialRef.current?.setHoverIndex(idx);
		tracesRef.current?.setHoverIndex(idx);
		playbackBarRef.current?.setCursor(idx, elapsed);
	}, []);

	const togglePanel = useCallback((key: PanelKey) => {
		setPanels((prev) => ({ ...prev, [key]: !prev[key] }));
	}, []);

	const handleSelectDomain = useCallback((id: DomainId) => {
		if (id === activeDomainId) return;
		const next = getCartridgeById(id);
		setActiveDomainId(id);
		setParams(getDefaultParams(next.controls));
		setSliceWindow(FULL_SLICE);
		setCustomSql(null);
		setQueryResult(null);
		setExploratoryResult(null);
		setQueryError(null);
		setActiveModal(null);
		setIsPlaying(false);
		setHasActiveCursor(false);
		syncPlayhead(null, 0);
	}, [activeDomainId, syncPlayhead]);

	const cartridgeSql = useMemo(() => activeCartridge.buildQuery(params), [activeCartridge, params]);
	const activeSql = customSql ?? cartridgeSql;

	useEffect(() => {
		if (status !== "ready" || !activeSql) return;
		const currentId = ++requestIdRef.current;
		const cartridge = activeCartridge;
		const sql = activeSql;
		const isCustom = customSql !== null;

		const timer = window.setTimeout(async () => {
			setIsQuerying(true);
			setQueryError(null);
			try {
				await ensureCartridgeInit(cartridge.id, cartridge.initSql);
				const result = await executeQuery(sql);
				if (requestIdRef.current !== currentId) return;

				if (!isCustom || isChartCompatible(result, cartridge.xColumn, sql)) {
					setQueryResult(result);
					setExploratoryResult(null);
					// Auto-select any newly computed custom SQL numeric columns.
					if (isCustom) {
						const derived = deriveCustomTraces(result, cartridge);
						if (derived.length > 0) {
							setSelectedSignalsByDomain((prev) => {
								const cur = prev[cartridge.id] ?? [];
								const additions = derived.map((d) => d.column).filter((c) => !cur.includes(c));
								return additions.length > 0 ? { ...prev, [cartridge.id]: [...cur, ...additions] } : prev;
							});
						}
					}
				} else {
					setExploratoryResult(result);
					setExploratoryRevision((r) => r + 1);
				}
			} catch (err) {
				if (requestIdRef.current !== currentId) return;
				setQueryError(err instanceof Error ? err.message : "Query execution failed");
			} finally {
				if (requestIdRef.current === currentId) setIsQuerying(false);
			}
		}, isCustom ? 0 : 40);

		return () => window.clearTimeout(timer);
	}, [status, activeCartridge, activeSql, customSql, ensureCartridgeInit, executeQuery]);

	const playbackTimeline = useMemo(
		() => buildPlaybackTimeline(queryResult, activeCartridge.xColumn, activeCartridge.playbackTimeColumn, sliceWindow),
		[queryResult, activeCartridge.xColumn, activeCartridge.playbackTimeColumn, sliceWindow],
	);

	const applyHover = useCallback(
		(target: "spatial" | "traces" | "both", index: number | null) => {
			if (playbackRef.current.isPlaying) return;
			if (index === null && playbackIndexRef.current !== null) {
				spatialRef.current?.setHoverIndex(playbackIndexRef.current);
				tracesRef.current?.setHoverIndex(playbackIndexRef.current);
				playbackBarRef.current?.setCursor(playbackIndexRef.current, playbackElapsedRef.current);
				return;
			}
			if (target !== "traces") spatialRef.current?.setHoverIndex(index);
			if (target !== "spatial") tracesRef.current?.setHoverIndex(index);
			const elapsed = index !== null && playbackTimeline ? getElapsedForIndex(playbackTimeline, index) : 0;
			playbackBarRef.current?.setCursor(index, elapsed);
		},
		[playbackTimeline],
	);

	const handleTraceHover = useCallback((i: number | null) => applyHover("spatial", i), [applyHover]);
	const handleSpatialHover = useCallback((i: number | null) => applyHover("traces", i), [applyHover]);
	const handleSyncHover = useCallback((i: number | null) => applyHover("both", i), [applyHover]);

	const handleParamChange = useCallback((id: string, value: number) => {
		setCustomSql(null);
		setExploratoryResult(null);
		setSqlRevision((r) => r + 1);
		setParams((prev) => ({ ...prev, [id]: value }));
	}, []);

	const handleResetParams = useCallback(() => {
		setCustomSql(null);
		setExploratoryResult(null);
		setSqlRevision((r) => r + 1);
		setParams(getDefaultParams(activeCartridge.controls));
	}, [activeCartridge]);

	const handleRunCustomSql = useCallback((sql: string) => {
		if (!isReadOnlyStatement(sql)) {
			setQueryError(READ_ONLY_SQL_ERROR);
			return;
		}
		setQueryError(null);
		setCustomSql(sql);
	}, []);

	const handleExplainQuery = useCallback(async (sql: string) => {
		await ensureCartridgeInit(activeCartridge.id, activeCartridge.initSql);
		return explainQuery(sql);
	}, [activeCartridge.id, activeCartridge.initSql, ensureCartridgeInit, explainQuery]);

	const handleRunAuxQuery = useCallback(async (sql: string) => {
		await ensureCartridgeInit(activeCartridge.id, activeCartridge.initSql);
		return executeQuery(sql);
	}, [activeCartridge.id, activeCartridge.initSql, ensureCartridgeInit, executeQuery]);

	const derivedTraces = useMemo(() => deriveCustomTraces(queryResult, activeCartridge), [queryResult, activeCartridge]);
	const allTraces = useMemo(() => [...activeCartridge.traces, ...derivedTraces], [activeCartridge.traces, derivedTraces]);
	const extraColorOptions: SpatialColorOption[] = useMemo(
		() => derivedTraces.map((t) => ({ column: t.column, label: `${t.label} (SQL)`, unit: t.unit, scale: "sequential" })),
		[derivedTraces],
	);

	const handleToggleSignal = useCallback((col: string) => {
		setSelectedSignalsByDomain((prev) => {
			const cur = prev[activeDomainId] ?? [];
			return { ...prev, [activeDomainId]: cur.includes(col) ? cur.filter((c) => c !== col) : [...cur, col] };
		});
	}, [activeDomainId]);

	const handleSelectDefaultSignals = useCallback(() => {
		setSelectedSignalsByDomain((prev) => ({ ...prev, [activeDomainId]: getDefaultSignalColumns(activeCartridge.traces) }));
	}, [activeDomainId, activeCartridge.traces]);

	const handleSelectAllSignals = useCallback(() => {
		setSelectedSignalsByDomain((prev) => ({ ...prev, [activeDomainId]: allTraces.map((t) => t.column) }));
	}, [activeDomainId, allTraces]);

	const latestTimingMs = exploratoryResult?.executionTimeMs ?? queryResult?.executionTimeMs ?? versionTimingMs;
	const isBusyLoading = status === "loading" || (!queryResult && isQuerying);
	const selectedSignals = selectedSignalsByDomain[activeDomainId] ?? [];
	const displayAccentColor = useMemo(() => getThemeAccent(activeCartridge.accentColor, settings.theme), [activeCartridge.accentColor, settings.theme]);
	const themedDomainTabs: DomainTabItem[] = useMemo(
		() => CARTRIDGES.map((c) => ({ id: c.id, name: c.name, codename: c.codename, accentColor: getThemeAccent(c.accentColor, settings.theme) })),
		[settings.theme],
	);

	const alertRangeFilter = useMemo(() => {
		if (!queryResult || !isSliceActive(sliceWindow)) return undefined;
		const { xMin, xMax } = getAxisBounds(queryResult.columnData[activeCartridge.xColumn], queryResult.rowCount);
		return sliceWindowToRange(sliceWindow, xMin, xMax);
	}, [queryResult, activeCartridge.xColumn, sliceWindow]);

	const sessionAnalysis = useMemo(
		() => queryResult ? analyzeCartridgeSession(activeCartridge, queryResult, params, analysisScope === "slice" ? alertRangeFilter : undefined) : { kpis: [], insights: [] },
		[queryResult, activeCartridge, params, analysisScope, alertRangeFilter],
	);

	const alertReport = useMemo(
		() => (activeModal === "alerts" && queryResult ? analyzeCartridgeAlerts(activeCartridge, queryResult, params, alertRangeFilter) : null),
		[activeModal, activeCartridge, queryResult, params, alertRangeFilter],
	);

	useEffect(() => {
		if (!playbackTimeline) { syncPlayhead(null, 0); return; }
		if (!playbackRef.current.isPlaying && !playbackRef.current.hasActiveCursor) return;
		const curIdx = playbackIndexRef.current;
		if (curIdx !== null && curIdx >= playbackTimeline.startIdx && curIdx <= playbackTimeline.endIdx) {
			syncPlayhead(curIdx, getElapsedForIndex(playbackTimeline, curIdx));
		} else {
			syncPlayhead(playbackTimeline.startIdx, 0);
		}
	}, [playbackTimeline, syncPlayhead]);

	useEffect(() => {
		if (!panels.traces || !playbackTimeline) return;
		if (!playbackRef.current.isPlaying && !playbackRef.current.hasActiveCursor) return;
		playbackBarRef.current?.setCursor(playbackIndexRef.current, playbackElapsedRef.current);
	}, [panels.traces, playbackTimeline]);

	useEffect(() => {
		if (!isPlaying || !playbackTimeline) return;
		let rafId = 0;
		let lastTs = performance.now();
		const step = (now: number) => {
			const dtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
			lastTs = now;
			let nextElapsed = playbackElapsedRef.current + dtSec * playbackRef.current.speed;
			if (nextElapsed >= playbackTimeline.totalDurationSec) {
				if (playbackRef.current.loop) {
					nextElapsed %= Math.max(playbackTimeline.totalDurationSec, 1e-6);
				} else {
					syncPlayhead(playbackTimeline.endIdx, playbackTimeline.totalDurationSec);
					setIsPlaying(false);
					return;
				}
			}
			syncPlayhead(findPlaybackIndexAtTime(playbackTimeline, nextElapsed), nextElapsed);
			rafId = window.requestAnimationFrame(step);
		};
		rafId = window.requestAnimationFrame(step);
		return () => window.cancelAnimationFrame(rafId);
	}, [isPlaying, playbackTimeline, syncPlayhead]);

	const handleTogglePlay = useCallback(() => {
		if (!playbackTimeline) return;
		if (isPlaying) { setIsPlaying(false); return; }
		const atEnd = playbackElapsedRef.current >= playbackTimeline.totalDurationSec - 0.05;
		if (!hasActiveCursor || atEnd) syncPlayhead(playbackTimeline.startIdx, 0);
		else syncPlayhead(findPlaybackIndexAtTime(playbackTimeline, playbackElapsedRef.current), playbackElapsedRef.current);
		setHasActiveCursor(true);
		setIsPlaying(true);
	}, [playbackTimeline, isPlaying, hasActiveCursor, syncPlayhead]);

	const handleRestartPlayback = useCallback(() => {
		if (!playbackTimeline) return;
		setHasActiveCursor(true);
		syncPlayhead(playbackTimeline.startIdx, 0);
	}, [playbackTimeline, syncPlayhead]);

	const handleStopPlayback = useCallback(() => {
		setIsPlaying(false);
		setHasActiveCursor(false);
		syncPlayhead(null, 0);
	}, [syncPlayhead]);

	const handleSeekTime = useCallback((elapsedSec: number) => {
		if (!playbackTimeline) return;
		const clamped = clamp(elapsedSec, 0, playbackTimeline.totalDurationSec);
		setHasActiveCursor(true);
		syncPlayhead(findPlaybackIndexAtTime(playbackTimeline, clamped), clamped);
	}, [playbackTimeline, syncPlayhead]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.code !== "Space" || e.repeat || activeModal !== null || !playbackTimeline) return;
			const target = e.target as HTMLElement | null;
			const tag = target?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || target?.isContentEditable || target?.getAttribute("role") === "slider") return;
			e.preventDefault();
			handleTogglePlay();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [activeModal, playbackTimeline, handleTogglePlay]);

	const openModal = useCallback((modal: Exclude<ActiveModal, null>) => {
		setIsPlaying(false);
		setActiveModal(modal);
	}, []);

	const handleFocusAlert = useCallback((alert: TelemetryAlert) => {
		if (!queryResult) return;
		const { xMin, xMax } = getAxisBounds(queryResult.columnData[activeCartridge.xColumn], queryResult.rowCount);
		setIsPlaying(false);
		setHasActiveCursor(false);
		syncPlayhead(null, 0);
		setSliceWindow(rangeToSliceWindow(alert.focusStartX, alert.focusEndX, xMin, xMax));
		handleSyncHover(alert.peakIndex);
		setActiveModal(null);
	}, [queryResult, activeCartridge.xColumn, handleSyncHover, syncPlayhead]);

	const effectivePlaying = isPlaying && Boolean(playbackTimeline);
	const effectiveCursor = hasActiveCursor && Boolean(playbackTimeline);
	const hasLeftOpen = panels.spatial || panels.analysis;
	const hasRightOpen = panels.traces || panels.sql;
	const isTwoCol = hasLeftOpen && hasRightOpen;
	const topAlertError = initError ?? (!panels.sql ? queryError : null);

	return (
		<div className="min-h-screen w-full flex flex-col bg-slate-950 text-slate-100">
			<WorkbenchHeader
				domains={themedDomainTabs}
				activeDomainId={activeDomainId}
				onSelectDomain={handleSelectDomain}
				settings={settings}
				onChangeSettings={setSettings}
				onOpenInfo={() => openModal("info")}
			/>

			<div className="flex-1 w-full max-w-[1920px] mx-auto p-3 sm:p-3.5 pb-4 flex flex-col gap-3">
				<ControlBar
					subtitle={activeCartridge.subtitle}
					accentColor={displayAccentColor}
					controls={activeCartridge.controls}
					values={params}
					isOpen={panels.controls}
					onToggleOpen={() => togglePanel("controls")}
					onChange={handleParamChange}
					onReset={handleResetParams}
					disabled={status !== "ready"}
				/>

				{topAlertError && (
					<div role="alert" className="rounded-xs border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-600 dark:text-rose-200 font-mono truncate">
						{topAlertError}
					</div>
				)}

				<main className={isTwoCol ? "flex-1 grid grid-cols-1 md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-3.5 items-stretch" : "flex-1 flex flex-col gap-3.5"}>
					<div className={getColumnClass(hasLeftOpen, isTwoCol, panels.controls)}>
						<section aria-labelledby="spatial-section-title" className={getSectionClass("top", panels.spatial, panels.analysis)}>
							<SpatialCanvas
								key={activeDomainId}
								ref={spatialRef}
								config={activeCartridge.spatial}
								scatterConfig={activeCartridge.scatter}
								extraColorOptions={extraColorOptions}
								params={params}
								xColumn={activeCartridge.xColumn}
								xLabel={activeCartridge.xLabel}
								xUnit={activeCartridge.xUnit}
								accentColor={displayAccentColor}
								queryResult={queryResult}
								sliceWindow={sliceWindow}
								colormap={settings.colormap}
								theme={settings.theme}
								isOpen={panels.spatial}
								onToggleOpen={() => togglePanel("spatial")}
								onChangeSlice={setSliceWindow}
								onHoverIndex={handleSpatialHover}
								onOpenAlerts={() => openModal("alerts")}
								isPlaying={effectivePlaying}
								isLoading={isBusyLoading}
							/>
						</section>

						<section aria-labelledby="analysis-section-title" className={getSectionClass("bottom", panels.analysis, panels.spatial)}>
							<EngineersAnalysis
								analysis={sessionAnalysis}
								analysisScope={analysisScope}
								onChangeScope={setAnalysisScope}
								queryResult={queryResult}
								xColumn={activeCartridge.xColumn}
								xUnit={activeCartridge.xUnit}
								accentColor={displayAccentColor}
								sliceWindow={sliceWindow}
								isOpen={panels.analysis}
								isLoading={isBusyLoading}
								onToggleOpen={() => togglePanel("analysis")}
								onChangeSlice={setSliceWindow}
								onHoverIndex={handleSyncHover}
							/>
						</section>
					</div>

					<div className={getColumnClass(hasRightOpen, isTwoCol, panels.controls)}>
						<section aria-labelledby="traces-section-title" className={getSectionClass("top", panels.traces, panels.sql)}>
							<StackedTraces
								key={activeDomainId}
								ref={tracesRef}
								traces={allTraces}
								selectedColumns={selectedSignals}
								onToggleColumn={handleToggleSignal}
								onSelectDefaults={handleSelectDefaultSignals}
								onSelectAll={handleSelectAllSignals}
								xColumn={activeCartridge.xColumn}
								xLabel={activeCartridge.xLabel}
								xUnit={activeCartridge.xUnit}
								accentColor={displayAccentColor}
								queryResult={queryResult}
								sliceWindow={sliceWindow}
								regime={activeCartridge.regime}
								params={params}
								theme={settings.theme}
								fontSize={settings.fontSize}
								isOpen={panels.traces}
								onToggleOpen={() => togglePanel("traces")}
								onChangeSlice={setSliceWindow}
								onHoverIndex={handleTraceHover}
								isPlaying={effectivePlaying}
								isLoading={isBusyLoading}
								footer={
									<PlaybackBar
										ref={playbackBarRef}
										timeline={playbackTimeline}
										queryResult={queryResult}
										xColumn={activeCartridge.xColumn}
										xUnit={activeCartridge.xUnit}
										accentColor={displayAccentColor}
										hud={activeCartridge.hud}
										regime={activeCartridge.regime}
										isPlaying={effectivePlaying}
										hasActiveCursor={effectiveCursor}
										speed={playbackSpeed}
										loop={loopPlayback}
										isSliced={isSliceActive(sliceWindow)}
										disabled={status !== "ready" || isBusyLoading}
										onTogglePlay={handleTogglePlay}
										onRestart={handleRestartPlayback}
										onStop={handleStopPlayback}
										onSeekTime={handleSeekTime}
										onChangeSpeed={setPlaybackSpeed}
										onToggleLoop={() => setLoopPlayback((prev) => !prev)}
									/>
								}
							/>
						</section>

						<section aria-labelledby="sql-section-title" className={getSectionClass("bottom", panels.sql, panels.traces)}>
							<GlassCockpit
								key={activeDomainId}
								activeSql={activeSql}
								executedSql={exploratoryResult?.sql ?? queryResult?.sql ?? null}
								queryResult={queryResult}
								exploratoryResult={exploratoryResult}
								exploratoryRevision={exploratoryRevision}
								executionTimeMs={latestTimingMs}
								rowCount={exploratoryResult?.rowCount ?? queryResult?.rowCount ?? null}
								featureBadge={activeCartridge.featureBadge}
								accentColor={displayAccentColor}
								isCustomSql={customSql !== null}
								sqlRevision={sqlRevision}
								queryError={queryError}
								isQuerying={isQuerying}
								isOpen={panels.sql}
								sqlPresets={activeCartridge.sqlPresets}
								onToggleOpen={() => togglePanel("sql")}
								onRunCustomSql={handleRunCustomSql}
								onResetCustomSql={() => { setCustomSql(null); setExploratoryResult(null); setQueryError(null); }}
								onExplain={handleExplainQuery}
								onRunAuxQuery={handleRunAuxQuery}
							/>
						</section>
					</div>
				</main>
			</div>

			<WorkbenchFooter
				engineStatus={status}
				duckdbVersion={version}
				latestTimingMs={latestTimingMs}
				isBusy={isQuerying}
				onOpenInfo={() => openModal("info")}
			/>

			{activeModal === "info" && (
				<WorkbenchModal
					onClose={() => setActiveModal(null)}
					engineStatus={status}
					duckdbVersion={version}
					latestTimingMs={latestTimingMs}
					rowCount={queryResult?.rowCount ?? null}
					activeDomainName={activeCartridge.name}
					activeCodename={activeCartridge.codename}
					featureBadge={activeCartridge.featureBadge}
					accentColor={displayAccentColor}
				/>
			)}

			{activeModal === "alerts" && alertReport && (
				<AlertsModal
					report={alertReport}
					flagLabel={activeCartridge.spatial.flagLabel ?? "alerts"}
					flagColor={activeCartridge.spatial.flagColor}
					xUnit={activeCartridge.xUnit}
					accentColor={displayAccentColor}
					activeSliceRange={alertRangeFilter}
					onResetSlice={() => setSliceWindow(FULL_SLICE)}
					onFocusAlert={handleFocusAlert}
					onClose={() => setActiveModal(null)}
				/>
			)}
		</div>
	);
}
