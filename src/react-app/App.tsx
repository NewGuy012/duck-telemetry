import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDuckDB } from "./db/useDuckDB";
import { AlertsModal } from "./components/AlertsModal";
import { ControlBar } from "./components/ControlBar";
import {
	EngineersAnalysis,
	type AnalysisScope,
} from "./components/EngineersAnalysis";
import { GlassCockpit } from "./components/GlassCockpit";
import { PlaybackBar, type PlaybackBarHandle } from "./components/PlaybackBar";
import {
	SpatialCanvas,
	type SpatialCanvasHandle,
} from "./components/SpatialCanvas";
import {
	StackedTraces,
	type StackedTracesHandle,
} from "./components/StackedTraces";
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
import { isReadOnlyStatement, READ_ONLY_SQL_ERROR } from "./utils/sqlHighlight";
import {
	DEFAULT_WORKBENCH_SETTINGS,
	type DomainId,
	type FontSizePreset,
	type QueryResult,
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
const VALID_COLORMAPS = new Set<ColormapPreset>(
	COLORMAP_OPTIONS.map((c) => c.id),
);

function loadSavedSettings(): WorkbenchSettings {
	try {
		const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
		if (!raw) return DEFAULT_WORKBENCH_SETTINGS;
		const parsed = JSON.parse(raw) as Partial<WorkbenchSettings> | null;
		if (!parsed || typeof parsed !== "object") return DEFAULT_WORKBENCH_SETTINGS;
		const theme: ThemeMode = parsed.theme === "light" ? "light" : "dark";
		const fontSize: FontSizePreset =
			parsed.fontSize === "sm" || parsed.fontSize === "lg"
				? parsed.fontSize
				: "md";
		const colormap: ColormapPreset =
			parsed.colormap && VALID_COLORMAPS.has(parsed.colormap)
				? parsed.colormap
				: "telemetry";
		return { theme, fontSize, colormap };
	} catch {
		return DEFAULT_WORKBENCH_SETTINGS;
	}
}

function getThemeAccent(hex: string, theme: ThemeMode): string {
	if (theme === "dark" || !/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
	const scale = (slice: string) =>
		Math.round(Number.parseInt(slice, 16) * 0.65)
			.toString(16)
			.padStart(2, "0");
	return `#${scale(hex.slice(1, 3))}${scale(hex.slice(3, 5))}${scale(hex.slice(5, 7))}`;
}

function getDefaultSignalColumns(traces: TraceDef[]): string[] {
	return traces
		.filter((t) => t.defaultVisible !== false)
		.map((t) => t.column);
}

function createInitialSignalSelection(): Record<DomainId, string[]> {
	const out = {} as Record<DomainId, string[]>;
	for (const c of CARTRIDGES) out[c.id] = getDefaultSignalColumns(c.traces);
	return out;
}

// Keep full Tailwind utility strings intact so static scanning emits each breakpoint height rule.
const COLUMN_HEIGHT_CLASSES = {
	twoCol: {
		controlsOpen: "md:h-[max(960px,calc(100vh-14rem))]",
		controlsClosed: "md:h-[max(960px,calc(100vh-11.25rem))]",
	},
	singleCol: {
		controlsOpen: "flex-1 md:flex-none md:h-[max(960px,calc(100vh-20.25rem))]",
		controlsClosed: "flex-1 md:flex-none md:h-[max(960px,calc(100vh-17.5rem))]",
	},
} as const;

function getColumnWrapperClass(
	hasOpenPanel: boolean,
	isTwoCol: boolean,
	isControlsOpen: boolean,
): string {
	if (!hasOpenPanel) return "shrink-0 flex flex-col gap-4 min-w-0";
	const colMode = isTwoCol ? "twoCol" : "singleCol";
	const ctrlMode = isControlsOpen ? "controlsOpen" : "controlsClosed";
	return `flex flex-col gap-4 min-w-0 ${COLUMN_HEIGHT_CLASSES[colMode][ctrlMode]}`;
}

function getSectionClass(
	slot: "top" | "bottom",
	isOpen: boolean,
	partnerOpen: boolean,
): string {
	if (!isOpen) return "shrink-0 flex flex-col min-w-0";
	if (slot === "top") {
		return partnerOpen
			? "flex flex-col h-[460px] sm:h-[500px] md:h-auto md:flex-[3] md:min-h-[540px] min-w-0"
			: "flex-1 flex flex-col h-[520px] md:h-auto md:min-h-[580px] min-w-0";
	}
	return partnerOpen
		? "flex flex-col h-[320px] sm:h-[340px] md:h-auto md:flex-[2] md:min-h-[360px] min-w-0"
		: "flex-1 flex flex-col min-h-[380px] md:h-auto md:min-h-[420px] min-w-0";
}

export default function App() {
	const {
		status,
		version,
		versionTimingMs,
		initError,
		ensureCartridgeInit,
		executeQuery,
		explainQuery,
	} = useDuckDB();

	const [activeDomainId, setActiveDomainId] = useState<DomainId>("motorsport");
	const activeCartridge = useMemo(
		() => getCartridgeById(activeDomainId),
		[activeDomainId],
	);

	const [params, setParams] = useState<Record<string, number>>(() =>
		getDefaultParams(activeCartridge.controls),
	);
	const [selectedSignalsByDomain, setSelectedSignalsByDomain] = useState<
		Record<DomainId, string[]>
	>(createInitialSignalSelection);
	const [sliceWindow, setSliceWindow] = useState<SliceWindow>(FULL_SLICE);

	const [customSql, setCustomSql] = useState<string | null>(null);
	const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
	const [queryError, setQueryError] = useState<string | null>(null);
	const [isQuerying, setIsQuerying] = useState(false);
	const [panels, setPanels] = useState<Record<PanelKey, boolean>>(INITIAL_PANELS);
	const [sqlRevision, setSqlRevision] = useState(0);
	const [activeModal, setActiveModal] = useState<ActiveModal>(null);
	const [settings, setSettings] = useState<WorkbenchSettings>(loadSavedSettings);
	const [isPlaying, setIsPlaying] = useState(false);
	const [hasActiveCursor, setHasActiveCursor] = useState(false);
	const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
	const [loopPlayback, setLoopPlayback] = useState(false);
	const [analysisScope, setAnalysisScope] = useState<AnalysisScope>("slice");

	useEffect(() => {
		const root = document.documentElement;
		root.classList.toggle("dark", settings.theme === "dark");
		root.classList.toggle("light", settings.theme === "light");
		root.style.fontSize =
			settings.fontSize === "sm"
				? "14px"
				: settings.fontSize === "lg"
					? "18px"
					: "16px";
		try {
			window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
		} catch {
			// Ignore storage errors in private contexts.
		}
	}, [settings]);

	const requestIdRef = useRef(0);
	const spatialRef = useRef<SpatialCanvasHandle | null>(null);
	const tracesRef = useRef<StackedTracesHandle | null>(null);
	const playbackBarRef = useRef<PlaybackBarHandle | null>(null);
	const playbackElapsedRef = useRef(0);
	const playbackIndexRef = useRef<number | null>(null);
	const playbackRef = useRef({
		speed: playbackSpeed,
		loop: loopPlayback,
		isPlaying,
		hasActiveCursor,
	});

	useEffect(() => {
		playbackRef.current = {
			speed: playbackSpeed,
			loop: loopPlayback,
			isPlaying,
			hasActiveCursor,
		};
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

	const handleSelectDomain = useCallback(
		(id: DomainId) => {
			if (id === activeDomainId) return;
			const next = getCartridgeById(id);
			setActiveDomainId(id);
			setParams(getDefaultParams(next.controls));
			setSliceWindow(FULL_SLICE);
			setCustomSql(null);
			setQueryResult(null);
			setQueryError(null);
			setActiveModal(null);
			setIsPlaying(false);
			setHasActiveCursor(false);
			syncPlayhead(null, 0);
		},
		[activeDomainId, syncPlayhead],
	);

	const cartridgeSql = useMemo(
		() => activeCartridge.buildQuery(params),
		[activeCartridge, params],
	);

	const activeSql = customSql ?? cartridgeSql;

	useEffect(() => {
		if (status !== "ready" || !activeSql) return;

		const currentId = ++requestIdRef.current;
		const cartridge = activeCartridge;
		const sql = activeSql;
		const debounceMs = customSql !== null ? 0 : 40;

		const timer = window.setTimeout(async () => {
			setIsQuerying(true);
			setQueryError(null);
			try {
				await ensureCartridgeInit(cartridge.id, cartridge.initSql);
				const result = await executeQuery(sql);
				if (requestIdRef.current !== currentId) return;
				setQueryResult(result);
			} catch (err) {
				if (requestIdRef.current !== currentId) return;
				setQueryError(
					err instanceof Error ? err.message : "Query execution failed",
				);
			} finally {
				if (requestIdRef.current === currentId) {
					setIsQuerying(false);
				}
			}
		}, debounceMs);

		return () => window.clearTimeout(timer);
	}, [status, activeCartridge, activeSql, customSql, ensureCartridgeInit, executeQuery]);

	const applyHover = useCallback(
		(target: "spatial" | "traces" | "both", index: number | null) => {
			if (playbackRef.current.isPlaying) return;
			if (index === null && playbackIndexRef.current !== null) {
				spatialRef.current?.setHoverIndex(playbackIndexRef.current);
				tracesRef.current?.setHoverIndex(playbackIndexRef.current);
				return;
			}
			if (target !== "traces") spatialRef.current?.setHoverIndex(index);
			if (target !== "spatial") tracesRef.current?.setHoverIndex(index);
		},
		[],
	);

	const handleTraceHover = useCallback(
		(index: number | null) => applyHover("spatial", index),
		[applyHover],
	);
	const handleSpatialHover = useCallback(
		(index: number | null) => applyHover("traces", index),
		[applyHover],
	);
	const handleSyncHover = useCallback(
		(index: number | null) => applyHover("both", index),
		[applyHover],
	);

	const handleParamChange = useCallback((id: string, value: number) => {
		setCustomSql(null);
		setSqlRevision((r) => r + 1);
		setParams((prev) => ({ ...prev, [id]: value }));
	}, []);

	const handleResetParams = useCallback(() => {
		setCustomSql(null);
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

	const handleExplainQuery = useCallback(
		async (sql: string) => {
			await ensureCartridgeInit(activeCartridge.id, activeCartridge.initSql);
			return explainQuery(sql);
		},
		[activeCartridge.id, activeCartridge.initSql, ensureCartridgeInit, explainQuery],
	);

	const handleToggleSignal = useCallback(
		(column: string) => {
			setSelectedSignalsByDomain((prev) => {
				const current = prev[activeDomainId] ?? [];
				const next = current.includes(column)
					? current.filter((c) => c !== column)
					: [...current, column];
				return { ...prev, [activeDomainId]: next };
			});
		},
		[activeDomainId],
	);

	const handleSelectDefaultSignals = useCallback(() => {
		setSelectedSignalsByDomain((prev) => ({
			...prev,
			[activeDomainId]: getDefaultSignalColumns(activeCartridge.traces),
		}));
	}, [activeDomainId, activeCartridge.traces]);

	const handleSelectAllSignals = useCallback(() => {
		setSelectedSignalsByDomain((prev) => ({
			...prev,
			[activeDomainId]: activeCartridge.traces.map((t) => t.column),
		}));
	}, [activeDomainId, activeCartridge.traces]);

	const latestTimingMs = queryResult?.executionTimeMs ?? versionTimingMs;
	const isBusyLoading = status === "loading" || (!queryResult && isQuerying);
	const selectedSignals = selectedSignalsByDomain[activeDomainId] ?? [];
	const displayAccentColor = useMemo(
		() => getThemeAccent(activeCartridge.accentColor, settings.theme),
		[activeCartridge.accentColor, settings.theme],
	);
	const themedDomainTabs: DomainTabItem[] = useMemo(
		() =>
			CARTRIDGES.map((c) => ({
				id: c.id,
				name: c.name,
				codename: c.codename,
				accentColor: getThemeAccent(c.accentColor, settings.theme),
			})),
		[settings.theme],
	);
	const alertRangeFilter = useMemo(() => {
		if (!queryResult || !isSliceActive(sliceWindow)) return undefined;
		const { xMin, xMax } = getAxisBounds(
			queryResult.columnData[activeCartridge.xColumn],
			queryResult.rowCount,
		);
		return sliceWindowToRange(sliceWindow, xMin, xMax);
	}, [queryResult, activeCartridge.xColumn, sliceWindow]);

	const sessionAnalysis = useMemo(() => {
		if (!queryResult) return { kpis: [], insights: [] };
		return analyzeCartridgeSession(
			activeCartridge,
			queryResult,
			params,
			analysisScope === "slice" ? alertRangeFilter : undefined,
		);
	}, [queryResult, activeCartridge, params, analysisScope, alertRangeFilter]);

	const alertReport = useMemo(() => {
		if (activeModal !== "alerts" || !queryResult) return null;
		return analyzeCartridgeAlerts(
			activeCartridge,
			queryResult,
			params,
			alertRangeFilter,
		);
	}, [activeModal, activeCartridge, queryResult, params, alertRangeFilter]);

	const playbackTimeline = useMemo(
		() =>
			buildPlaybackTimeline(
				queryResult,
				activeCartridge.xColumn,
				activeCartridge.playbackTimeColumn,
				sliceWindow,
			),
		[
			queryResult,
			activeCartridge.xColumn,
			activeCartridge.playbackTimeColumn,
			sliceWindow,
		],
	);

	// Re-sync playhead only when the active timeline range or query result changes.
	useEffect(() => {
		if (!playbackTimeline) {
			syncPlayhead(null, 0);
			return;
		}
		if (!playbackRef.current.isPlaying && !playbackRef.current.hasActiveCursor) {
			return;
		}

		const curIdx = playbackIndexRef.current;
		if (
			curIdx !== null &&
			curIdx >= playbackTimeline.startIdx &&
			curIdx <= playbackTimeline.endIdx
		) {
			const nextElapsed = getElapsedForIndex(playbackTimeline, curIdx);
			syncPlayhead(curIdx, nextElapsed);
		} else {
			syncPlayhead(playbackTimeline.startIdx, 0);
		}
	}, [playbackTimeline, syncPlayhead]);

	// Restore scrubber DOM state if the Time Series panel is re-opened while paused on a cursor.
	useEffect(() => {
		if (!panels.traces || !playbackTimeline) return;
		if (!playbackRef.current.isPlaying && !playbackRef.current.hasActiveCursor) {
			return;
		}
		playbackBarRef.current?.setCursor(
			playbackIndexRef.current,
			playbackElapsedRef.current,
		);
	}, [panels.traces, playbackTimeline]);

	// 60fps imperative playback loop (updates canvas overlays and scrubber DOM without React re-renders).
	useEffect(() => {
		if (!isPlaying || !playbackTimeline) return;
		let rafId = 0;
		let lastTs = performance.now();

		const step = (now: number) => {
			const dtSec = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
			lastTs = now;
			let nextElapsed =
				playbackElapsedRef.current + dtSec * playbackRef.current.speed;

			if (nextElapsed >= playbackTimeline.totalDurationSec) {
				if (playbackRef.current.loop) {
					nextElapsed =
						nextElapsed % Math.max(playbackTimeline.totalDurationSec, 1e-6);
				} else {
					syncPlayhead(
						playbackTimeline.endIdx,
						playbackTimeline.totalDurationSec,
					);
					setIsPlaying(false);
					return;
				}
			}

			const nextIdx = findPlaybackIndexAtTime(playbackTimeline, nextElapsed);
			syncPlayhead(nextIdx, nextElapsed);
			rafId = window.requestAnimationFrame(step);
		};

		rafId = window.requestAnimationFrame(step);
		return () => window.cancelAnimationFrame(rafId);
	}, [isPlaying, playbackTimeline, syncPlayhead]);

	const handleTogglePlay = useCallback(() => {
		if (!playbackTimeline) return;
		if (isPlaying) {
			setIsPlaying(false);
			return;
		}
		const atEnd =
			playbackElapsedRef.current >= playbackTimeline.totalDurationSec - 0.05;
		if (!hasActiveCursor || atEnd) {
			syncPlayhead(playbackTimeline.startIdx, 0);
		} else {
			const idx = findPlaybackIndexAtTime(
				playbackTimeline,
				playbackElapsedRef.current,
			);
			syncPlayhead(idx, playbackElapsedRef.current);
		}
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

	const handleSeekTime = useCallback(
		(elapsedSec: number) => {
			if (!playbackTimeline) return;
			const clamped = clamp(elapsedSec, 0, playbackTimeline.totalDurationSec);
			const idx = findPlaybackIndexAtTime(playbackTimeline, clamped);
			setHasActiveCursor(true);
			syncPlayhead(idx, clamped);
		},
		[playbackTimeline, syncPlayhead],
	);

	// Spacebar toggles Play/Pause when not typing in form fields or modals.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (
				e.code !== "Space" ||
				e.repeat ||
				activeModal !== null ||
				!playbackTimeline
			) {
				return;
			}
			const target = e.target as HTMLElement | null;
			const tag = target?.tagName;
			if (
				tag === "INPUT" ||
				tag === "TEXTAREA" ||
				tag === "SELECT" ||
				tag === "BUTTON" ||
				target?.isContentEditable ||
				target?.getAttribute("role") === "slider"
			) {
				return;
			}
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

	const handleFocusAlert = useCallback(
		(alert: TelemetryAlert) => {
			if (!queryResult) return;
			const { xMin, xMax } = getAxisBounds(
				queryResult.columnData[activeCartridge.xColumn],
				queryResult.rowCount,
			);
			setIsPlaying(false);
			setHasActiveCursor(false);
			syncPlayhead(null, 0);
			setSliceWindow(
				rangeToSliceWindow(alert.focusStartX, alert.focusEndX, xMin, xMax),
			);
			handleSyncHover(alert.peakIndex);
			setActiveModal(null);
		},
		[queryResult, activeCartridge.xColumn, handleSyncHover, syncPlayhead],
	);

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

			<div className="flex-1 w-full max-w-[1920px] mx-auto p-3 sm:p-4 pb-5 flex flex-col gap-3.5 sm:gap-4">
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
					<div
						role="alert"
						className="rounded-xl border border-rose-500/35 bg-rose-500/10 dark:bg-rose-950/40 px-4 py-2 text-xs text-rose-700 dark:text-rose-200 font-mono truncate"
					>
						{topAlertError}
					</div>
				)}

				<main
					className={
						isTwoCol
							? "flex-1 grid grid-cols-1 md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-4 items-stretch"
							: "flex-1 flex flex-col gap-4"
					}
				>
					<div
						className={getColumnWrapperClass(
							hasLeftOpen,
							isTwoCol,
							panels.controls,
						)}
					>
						<section
							aria-labelledby="spatial-section-title"
							className={getSectionClass("top", panels.spatial, panels.analysis)}
						>
							<SpatialCanvas
								key={activeDomainId}
								ref={spatialRef}
								config={activeCartridge.spatial}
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

						<section
							aria-labelledby="analysis-section-title"
							className={getSectionClass("bottom", panels.analysis, panels.spatial)}
						>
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

					<div
						className={getColumnWrapperClass(
							hasRightOpen,
							isTwoCol,
							panels.controls,
						)}
					>
						<section
							aria-labelledby="traces-section-title"
							className={getSectionClass("top", panels.traces, panels.sql)}
						>
							<StackedTraces
								key={activeDomainId}
								ref={tracesRef}
								traces={activeCartridge.traces}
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
										embedded
										timeline={playbackTimeline}
										queryResult={queryResult}
										xColumn={activeCartridge.xColumn}
										xUnit={activeCartridge.xUnit}
										accentColor={displayAccentColor}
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

						<section
							aria-labelledby="sql-section-title"
							className={getSectionClass("bottom", panels.sql, panels.traces)}
						>
							<GlassCockpit
								key={activeDomainId}
								activeSql={activeSql}
								executedSql={queryResult?.sql ?? null}
								executionTimeMs={latestTimingMs}
								rowCount={queryResult?.rowCount ?? null}
								featureBadge={activeCartridge.featureBadge}
								accentColor={displayAccentColor}
								isCustomSql={customSql !== null}
								sqlRevision={sqlRevision}
								queryError={queryError}
								isQuerying={isQuerying}
								isOpen={panels.sql}
								onToggleOpen={() => togglePanel("sql")}
								onRunCustomSql={handleRunCustomSql}
								onResetCustomSql={() => {
									setCustomSql(null);
									setQueryError(null);
								}}
								onExplain={handleExplainQuery}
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
