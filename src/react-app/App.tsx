import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDuckDB } from "./db/useDuckDB";
import { ControlBar } from "./components/ControlBar";
import { EngineersAnalysis } from "./components/EngineersAnalysis";
import { GlassCockpit } from "./components/GlassCockpit";
import {
	SpatialCanvas,
	type SpatialCanvasHandle,
} from "./components/SpatialCanvas";
import {
	StackedTraces,
	type StackedTracesHandle,
} from "./components/StackedTraces";
import { WorkbenchHeader, type DomainTabItem } from "./components/WorkbenchHeader";
import { WorkbenchModal, type ModalTab } from "./components/WorkbenchModal";
import { CARTRIDGES, getCartridgeById } from "./cartridges";
import { getDefaultParams } from "./cartridges/analysisHelpers";
import { COLORMAP_OPTIONS, type ColormapPreset } from "./utils/colorScales";
import { FULL_SLICE, type SliceWindow } from "./utils/slice";
import { isReadOnlyStatement } from "./utils/sqlHighlight";
import {
	DEFAULT_WORKBENCH_SETTINGS,
	type DomainId,
	type FontSizePreset,
	type QueryResult,
	type ThemeMode,
	type TraceDef,
	type WorkbenchSettings,
} from "./types/telemetry";

type PanelKey = "controls" | "spatial" | "analysis" | "traces" | "sql";

const INITIAL_PANELS: Record<PanelKey, boolean> = {
	controls: false,
	spatial: true,
	analysis: true,
	traces: true,
	sql: true,
};

const DOMAIN_TABS: DomainTabItem[] = CARTRIDGES.map((c) => ({
	id: c.id,
	name: c.name,
	codename: c.codename,
	accentColor: c.accentColor,
}));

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
		controlsOpen: "md:h-[max(960px,calc(100vh-10.5rem))]",
		controlsClosed: "md:h-[max(960px,calc(100vh-7.75rem))]",
	},
	singleCol: {
		controlsOpen: "flex-1 md:flex-none md:h-[max(960px,calc(100vh-16.75rem))]",
		controlsClosed: "flex-1 md:flex-none md:h-[max(960px,calc(100vh-14rem))]",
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
	const [modalTab, setModalTab] = useState<ModalTab | null>(null);
	const [settings, setSettings] = useState<WorkbenchSettings>(loadSavedSettings);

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

	const togglePanel = useCallback((key: PanelKey) => {
		setPanels((prev) => ({ ...prev, [key]: !prev[key] }));
	}, []);

	const handleSelectDomain = useCallback((id: DomainId) => {
		const next = getCartridgeById(id);
		setActiveDomainId(id);
		setParams(getDefaultParams(next.controls));
		setSliceWindow(FULL_SLICE);
		setCustomSql(null);
		setQueryResult(null);
		setQueryError(null);
		spatialRef.current?.setHoverIndex(null);
		tracesRef.current?.setHoverIndex(null);
	}, []);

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

	const handleTraceHover = useCallback((index: number | null) => {
		spatialRef.current?.setHoverIndex(index);
	}, []);

	const handleSpatialHover = useCallback((index: number | null) => {
		tracesRef.current?.setHoverIndex(index);
	}, []);

	const handleSyncHover = useCallback((index: number | null) => {
		spatialRef.current?.setHoverIndex(index);
		tracesRef.current?.setHoverIndex(index);
	}, []);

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
			setQueryError(
				"Custom SQL allows a single read-only query (SELECT, WITH, VALUES, EXPLAIN, DESCRIBE, SHOW, SUMMARIZE).",
			);
			return;
		}
		setQueryError(null);
		setCustomSql(sql);
	}, []);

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
	const themedDomainTabs = useMemo(
		() =>
			DOMAIN_TABS.map((d) => ({
				...d,
				accentColor: getThemeAccent(d.accentColor, settings.theme),
			})),
		[settings.theme],
	);
	const insights = useMemo(() => {
		if (!queryResult || !activeCartridge.analyzeResults) return [];
		return activeCartridge.analyzeResults(queryResult, params);
	}, [queryResult, activeCartridge, params]);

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
				engineStatus={status}
				duckdbVersion={version}
				latestTimingMs={latestTimingMs}
				isBusy={isQuerying}
				onOpenInfo={() => setModalTab("info")}
				onOpenSettings={() => setModalTab("settings")}
			/>

			<div className="flex-1 w-full max-w-[1920px] mx-auto p-3 sm:p-4 pb-6 flex flex-col gap-3.5 sm:gap-4">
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
								isLoading={isBusyLoading}
							/>
						</section>

						<section
							aria-labelledby="analysis-section-title"
							className={getSectionClass("bottom", panels.analysis, panels.spatial)}
						>
							<EngineersAnalysis
								insights={insights}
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
								isLoading={isBusyLoading}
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
								onExplain={explainQuery}
							/>
						</section>
					</div>
				</main>
			</div>

			<WorkbenchModal
				isOpen={modalTab !== null}
				activeTab={modalTab ?? "info"}
				onChangeTab={setModalTab}
				onClose={() => setModalTab(null)}
				settings={settings}
				onChangeSettings={setSettings}
				engineStatus={status}
				duckdbVersion={version}
				latestTimingMs={latestTimingMs}
				rowCount={queryResult?.rowCount ?? null}
				activeDomainName={activeCartridge.name}
				activeCodename={activeCartridge.codename}
				featureBadge={activeCartridge.featureBadge}
				accentColor={displayAccentColor}
			/>
		</div>
	);
}
