import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDuckDB } from "./db/useDuckDB";
import { ControlBar } from "./components/ControlBar";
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
import { CARTRIDGES, getCartridgeById } from "./cartridges";
import type {
	ControlDef,
	DomainId,
	QueryResult,
	TraceDef,
} from "./types/telemetry";

const DOMAIN_TABS: DomainTabItem[] = CARTRIDGES.map((c) => ({
	id: c.id,
	name: c.name,
	codename: c.codename,
	accentColor: c.accentColor,
}));

const FULL_SLICE: SliceWindow = { startPct: 0, endPct: 100 };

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
	const [isSqlOpen, setIsSqlOpen] = useState(true);
	const [sqlRevision, setSqlRevision] = useState(0);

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

	return (
		<div className="min-h-screen w-full flex flex-col bg-slate-950 text-slate-100">
			<WorkbenchHeader
				domains={DOMAIN_TABS}
				activeDomainId={activeDomainId}
				onSelectDomain={handleSelectDomain}
				engineStatus={status}
				duckdbVersion={version}
				latestTimingMs={latestTimingMs}
				isBusy={isQuerying}
			/>

			<div className="flex-1 w-full max-w-[1920px] mx-auto p-3 sm:p-3.5 flex flex-col gap-3">
				<ControlBar
					subtitle={activeCartridge.subtitle}
					accentColor={activeCartridge.accentColor}
					controls={activeCartridge.controls}
					values={params}
					onChange={handleParamChange}
					onReset={handleResetParams}
					disabled={status !== "ready"}
				/>

				{(initError || queryError) && (
					<div
						role="alert"
						className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-2 text-xs text-rose-200 font-mono truncate"
					>
						{initError ?? queryError}
					</div>
				)}

				{/* Two-Column Workbench: Left = Large Spatial Map, Right = Time Series + SQL */}
				<main className="flex-1 grid grid-cols-1 md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-3 items-start">
					{/* Left Column: Spatial View */}
					<section
						aria-labelledby="spatial-section-title"
						className="flex flex-col h-[400px] sm:h-[460px] md:sticky md:top-[70px] md:h-[calc(100vh-9.25rem)] md:min-h-[460px] md:max-h-[calc(100vh-5.25rem)] min-w-0"
					>
						<SpatialCanvas
							key={activeDomainId}
							ref={spatialRef}
							config={activeCartridge.spatial}
							xColumn={activeCartridge.xColumn}
							xLabel={activeCartridge.xLabel}
							xUnit={activeCartridge.xUnit}
							accentColor={activeCartridge.accentColor}
							queryResult={queryResult}
							sliceWindow={sliceWindow}
							onHoverIndex={handleSpatialHover}
							isLoading={isBusyLoading}
						/>
					</section>

					{/* Right Column: Time Series View + SQL View */}
					<div
						className={`flex flex-col gap-3 min-w-0 ${
							isSqlOpen
								? "md:min-h-[max(720px,calc(100vh-9.25rem))]"
								: "md:h-[calc(100vh-9.25rem)] md:min-h-[460px]"
						}`}
					>
						<section
							aria-labelledby="traces-section-title"
							className="flex flex-col h-[490px] sm:h-[520px] md:h-auto md:flex-[3] md:min-h-[450px] min-w-0"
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
								accentColor={activeCartridge.accentColor}
								queryResult={queryResult}
								sliceWindow={sliceWindow}
								onChangeSlice={setSliceWindow}
								onHoverIndex={handleTraceHover}
								isLoading={isBusyLoading}
							/>
						</section>

						<section
							aria-labelledby="sql-section-title"
							className={`flex flex-col min-w-0 ${
								isSqlOpen
									? "h-[300px] md:h-auto md:flex-[2] md:min-h-[258px]"
									: "shrink-0"
							}`}
						>
							<GlassCockpit
								key={activeDomainId}
								activeSql={activeSql}
								executedSql={queryResult?.sql ?? null}
								executionTimeMs={latestTimingMs}
								rowCount={queryResult?.rowCount ?? null}
								featureBadge={activeCartridge.featureBadge}
								accentColor={activeCartridge.accentColor}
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
		</div>
	);
}
