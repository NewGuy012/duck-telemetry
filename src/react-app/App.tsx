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
import type { SliceWindow } from "./components/TimeSliceBar";
import {
	WorkbenchHeader,
	type DomainTabItem,
} from "./components/WorkbenchHeader";
import { WorkbenchModal, type ModalTab } from "./components/WorkbenchModal";
import { CARTRIDGES, getCartridgeById } from "./cartridges";
import { COLORMAP_OPTIONS, type ColormapPreset } from "./utils/colorScales";
import {
	DEFAULT_WORKBENCH_SETTINGS,
	type ControlDef,
	type DomainId,
	type FontSizePreset,
	type QueryResult,
	type ThemeMode,
	type TraceDef,
	type WorkbenchSettings,
} from "./types/telemetry";

const DOMAIN_TABS: DomainTabItem[] = CARTRIDGES.map((c) => ({
	id: c.id,
	name: c.name,
	codename: c.codename,
	accentColor: c.accentColor,
}));

const FULL_SLICE: SliceWindow = { startPct: 0, endPct: 100 };
const SETTINGS_STORAGE_KEY = "telemetrysql-settings-v1";
const VALID_COLORMAPS = new Set<ColormapPreset>(
	COLORMAP_OPTIONS.map((c) => c.id),
);

function loadSavedSettings(): WorkbenchSettings {
	try {
		const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
		if (!raw) return DEFAULT_WORKBENCH_SETTINGS;
		const parsed = JSON.parse(raw) as Partial<WorkbenchSettings>;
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
	const r = Math.round(Number.parseInt(hex.slice(1, 3), 16) * 0.65);
	const g = Math.round(Number.parseInt(hex.slice(3, 5), 16) * 0.65);
	const b = Math.round(Number.parseInt(hex.slice(5, 7), 16) * 0.65);
	return `rgb(${r}, ${g}, ${b})`;
}

function getDefaultParams(controls: ControlDef[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const ctrl of controls) {
		out[ctrl.id] = ctrl.defaultValue;
	}
	return out;
}

function getDefaultSignalColumns(traces: TraceDef[]): string[] {
	return traces
		.filter((t) => t.defaultVisible !== false)
		.map((t) => t.column);
}

function createInitialSignalSelection(): Record<DomainId, string[]> {
	const out = {} as Record<DomainId, string[]>;
	for (const c of CARTRIDGES) {
		out[c.id] = getDefaultSignalColumns(c.traces);
	}
	return out;
}

function getColumnWrapperClass(
	hasOpenPanel: boolean,
	bothOpen: boolean,
	isTwoCol: boolean,
	isControlsOpen: boolean,
): string {
	if (!hasOpenPanel) return "shrink-0 flex flex-col gap-3 min-w-0";
	if (isTwoCol) {
		if (bothOpen) {
			return isControlsOpen
				? "flex flex-col gap-3 min-w-0 md:h-full md:min-h-[max(560px,calc(100vh-10.5rem))]"
				: "flex flex-col gap-3 min-w-0 md:h-full md:min-h-[max(560px,calc(100vh-7.75rem))]";
		}
		return isControlsOpen
			? "flex flex-col gap-3 min-w-0 md:h-full md:min-h-[calc(100vh-10.5rem)]"
			: "flex flex-col gap-3 min-w-0 md:h-full md:min-h-[calc(100vh-7.75rem)]";
	}
	if (bothOpen) {
		return isControlsOpen
			? "flex-1 flex flex-col gap-3 min-w-0 md:min-h-[max(560px,calc(100vh-13rem))]"
			: "flex-1 flex flex-col gap-3 min-w-0 md:min-h-[max(560px,calc(100vh-10.25rem))]";
	}
	return isControlsOpen
		? "flex-1 flex flex-col gap-3 min-w-0 md:min-h-[calc(100vh-13rem)]"
		: "flex-1 flex flex-col gap-3 min-w-0 md:min-h-[calc(100vh-10.25rem)]";
}

function getTopSectionClass(isOpen: boolean, partnerOpen: boolean): string {
	if (!isOpen) return "shrink-0 flex flex-col min-w-0";
	if (partnerOpen) {
		return "flex flex-col h-[390px] sm:h-[420px] md:h-auto md:flex-[3] md:min-h-[340px] min-w-0";
	}
	return "flex-1 flex flex-col h-[460px] md:h-auto md:min-h-[420px] min-w-0";
}

function getBottomSectionClass(isOpen: boolean, partnerOpen: boolean): string {
	if (!isOpen) return "shrink-0 flex flex-col min-w-0";
	if (partnerOpen) {
		return "flex flex-col h-[240px] md:h-auto md:flex-[2] md:min-h-[208px] min-w-0";
	}
	return "flex-1 flex flex-col min-h-[340px] md:h-auto min-w-0";
}

export default function App() {
	const {
		status,
		version,
		versionTimingMs,
		initError,
		executeStatement,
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
	const [isControlsOpen, setIsControlsOpen] = useState(false);
	const [isSpatialOpen, setIsSpatialOpen] = useState(true);
	const [isAnalysisOpen, setIsAnalysisOpen] = useState(true);
	const [isTracesOpen, setIsTracesOpen] = useState(true);
	const [isSqlOpen, setIsSqlOpen] = useState(true);
	const [sqlRevision, setSqlRevision] = useState(0);
	const [modalTab, setModalTab] = useState<ModalTab | null>(null);
	const [settings, setSettings] =
		useState<WorkbenchSettings>(loadSavedSettings);

	// Sync theme class, root font-size, and persisted settings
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
			window.localStorage.setItem(
				SETTINGS_STORAGE_KEY,
				JSON.stringify(settings),
			);
		} catch {
			// Ignore storage errors in private contexts
		}
	}, [settings]);

	const initializedDomainsRef = useRef<Set<DomainId>>(new Set());
	const requestIdRef = useRef(0);
	const spatialRef = useRef<SpatialCanvasHandle | null>(null);
	const tracesRef = useRef<StackedTracesHandle | null>(null);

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

	// Initialize cartridge tables on first activation and execute active SQL
	useEffect(() => {
		if (status !== "ready" || !activeSql) {
			return;
		}

		const currentId = ++requestIdRef.current;
		const cartridge = activeCartridge;
		const sql = activeSql;
		const debounceMs = customSql !== null ? 0 : 40;

		const timer = window.setTimeout(async () => {
			setIsQuerying(true);
			setQueryError(null);
			try {
				if (!initializedDomainsRef.current.has(cartridge.id)) {
					await executeStatement(cartridge.initSql);
					initializedDomainsRef.current.add(cartridge.id);
				}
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
	}, [
		status,
		activeCartridge,
		activeSql,
		customSql,
		executeStatement,
		executeQuery,
	]);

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

	const handleToggleSignal = useCallback(
		(column: string) => {
			setSelectedSignalsByDomain((prev) => {
				const current = prev[activeDomainId] ?? [];
				const exists = current.includes(column);
				const next = exists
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

	const hasLeftOpen = isSpatialOpen || isAnalysisOpen;
	const hasRightOpen = isTracesOpen || isSqlOpen;
	const isTwoCol = hasLeftOpen && hasRightOpen;

	const leftColClass = getColumnWrapperClass(
		hasLeftOpen,
		isSpatialOpen && isAnalysisOpen,
		isTwoCol,
		isControlsOpen,
	);
	const rightColClass = getColumnWrapperClass(
		hasRightOpen,
		isTracesOpen && isSqlOpen,
		isTwoCol,
		isControlsOpen,
	);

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

			<div className="flex-1 w-full max-w-[1920px] mx-auto p-3 sm:p-3.5 flex flex-col gap-3">
				<ControlBar
					subtitle={activeCartridge.subtitle}
					accentColor={displayAccentColor}
					controls={activeCartridge.controls}
					values={params}
					isOpen={isControlsOpen}
					onToggleOpen={() => setIsControlsOpen((o) => !o)}
					onChange={handleParamChange}
					onReset={handleResetParams}
					disabled={status !== "ready"}
				/>

				{(initError || queryError) && (
					<div
						role="alert"
						className="rounded-xl border border-rose-500/35 bg-rose-500/10 dark:bg-rose-950/40 px-4 py-2 text-xs text-rose-700 dark:text-rose-200 font-mono truncate"
					>
						{initError ?? queryError}
					</div>
				)}

				{/* Collapsible Two-Column Workbench */}
				<main
					className={
						isTwoCol
							? "flex-1 grid grid-cols-1 md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-3 items-stretch"
							: "flex-1 flex flex-col gap-3"
					}
				>
					{/* Left Column: Spatial View + Engineer's Analysis */}
					<div className={leftColClass}>
						<section
							aria-labelledby="spatial-section-title"
							className={getTopSectionClass(isSpatialOpen, isAnalysisOpen)}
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
								isOpen={isSpatialOpen}
								onToggleOpen={() => setIsSpatialOpen((o) => !o)}
								onChangeSlice={setSliceWindow}
								onHoverIndex={handleSpatialHover}
								isLoading={isBusyLoading}
							/>
						</section>

						<section
							aria-labelledby="analysis-section-title"
							className={getBottomSectionClass(isAnalysisOpen, isSpatialOpen)}
						>
							<EngineersAnalysis
								insights={insights}
								queryResult={queryResult}
								xColumn={activeCartridge.xColumn}
								xUnit={activeCartridge.xUnit}
								accentColor={displayAccentColor}
								sliceWindow={sliceWindow}
								isOpen={isAnalysisOpen}
								isLoading={isBusyLoading}
								onToggleOpen={() => setIsAnalysisOpen((o) => !o)}
								onChangeSlice={setSliceWindow}
								onHoverIndex={handleSyncHover}
							/>
						</section>
					</div>

					{/* Right Column: Time Series View + SQL View */}
					<div className={rightColClass}>
						<section
							aria-labelledby="traces-section-title"
							className={getTopSectionClass(isTracesOpen, isSqlOpen)}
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
								isOpen={isTracesOpen}
								onToggleOpen={() => setIsTracesOpen((o) => !o)}
								onChangeSlice={setSliceWindow}
								onHoverIndex={handleTraceHover}
								isLoading={isBusyLoading}
							/>
						</section>

						<section
							aria-labelledby="sql-section-title"
							className={getBottomSectionClass(isSqlOpen, isTracesOpen)}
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
								isOpen={isSqlOpen}
								onToggleOpen={() => setIsSqlOpen((o) => !o)}
								onRunCustomSql={(sql) => setCustomSql(sql)}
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
