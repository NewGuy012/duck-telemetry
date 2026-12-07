import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDuckDB } from "./db/useDuckDB";
import { ControlBar } from "./components/ControlBar";
import { GlassCockpit } from "./components/GlassCockpit";
import {
	SpatialCanvas,
	type SpatialCanvasHandle,
} from "./components/SpatialCanvas";
import { StackedTraces } from "./components/StackedTraces";
import {
	WorkbenchHeader,
	type DomainTabItem,
} from "./components/WorkbenchHeader";
import { getCartridgeById } from "./cartridges";
import type { ControlDef, DomainId, QueryResult } from "./types/telemetry";

const DOMAIN_TABS: DomainTabItem[] = [
	{
		id: "motorsport",
		name: "Motorsport",
		codename: "PitWall SQL",
		accentColor: "#22d3ee",
	},
	{
		id: "aerospace",
		name: "Aerospace",
		codename: "FlightDeck",
		accentColor: "#818cf8",
	},
	{
		id: "ev",
		name: "EV Battery",
		codename: "ThermalLab",
		accentColor: "#34d399",
	},
];

function getDefaultParams(controls: ControlDef[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const ctrl of controls) {
		out[ctrl.id] = ctrl.defaultValue;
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
		activeCartridge ? getDefaultParams(activeCartridge.controls) : {},
	);
	const [customSql, setCustomSql] = useState<string | null>(null);
	const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
	const [queryError, setQueryError] = useState<string | null>(null);
	const [isQuerying, setIsQuerying] = useState(false);

	const initializedDomainsRef = useRef<Set<DomainId>>(new Set());
	const requestIdRef = useRef(0);
	const spatialRef = useRef<SpatialCanvasHandle | null>(null);

	const handleSelectDomain = useCallback((id: DomainId) => {
		setActiveDomainId(id);
		const next = getCartridgeById(id);
		setParams(next ? getDefaultParams(next.controls) : {});
		setCustomSql(null);
		setQueryError(null);
		spatialRef.current?.setHoverIndex(null);
	}, []);

	const cartridgeSql = useMemo(() => {
		if (!activeCartridge) return "";
		return activeCartridge.buildQuery(params);
	}, [activeCartridge, params]);

	const activeSql = customSql ?? cartridgeSql;

	// Initialize cartridge tables on first activation and execute active SQL
	useEffect(() => {
		if (status !== "ready" || !activeCartridge || !activeSql) {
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

	const handleHoverIndex = useCallback((index: number | null) => {
		spatialRef.current?.setHoverIndex(index);
	}, []);

	const handleParamChange = useCallback((id: string, value: number) => {
		setCustomSql(null);
		setParams((prev) => ({ ...prev, [id]: value }));
	}, []);

	const handleResetParams = useCallback(() => {
		if (!activeCartridge) return;
		setCustomSql(null);
		setParams(getDefaultParams(activeCartridge.controls));
	}, [activeCartridge]);

	const latestTimingMs = queryResult?.executionTimeMs ?? versionTimingMs;
	const activeTab =
		DOMAIN_TABS.find((d) => d.id === activeDomainId) ?? DOMAIN_TABS[0];

	return (
		<div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-950 text-slate-100">
			<WorkbenchHeader
				domains={DOMAIN_TABS}
				activeDomainId={activeDomainId}
				onSelectDomain={handleSelectDomain}
				engineStatus={status}
				duckdbVersion={version}
				latestTimingMs={latestTimingMs}
				isBusy={isQuerying}
			/>

			{activeCartridge ? (
				<ControlBar
					subtitle={activeCartridge.subtitle}
					accentColor={activeCartridge.accentColor}
					controls={activeCartridge.controls}
					values={params}
					onChange={handleParamChange}
					onReset={handleResetParams}
					disabled={status !== "ready"}
				/>
			) : (
				<div className="h-11 shrink-0 border-b border-slate-800/80 bg-slate-950/80 px-4 flex items-center text-xs text-slate-500 font-mono">
					Cartridge pending — scheduled for Phase 4.
				</div>
			)}

			{(initError || queryError) && (
				<div className="border-b border-rose-500/30 bg-rose-950/40 px-4 py-1.5 text-xs text-rose-200 font-mono truncate">
					{initError ?? queryError}
				</div>
			)}

			{/* 40% / 60% Main Workspace */}
			{activeCartridge ? (
				<main className="flex-1 min-h-0 flex flex-col lg:flex-row divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
					<section className="w-full lg:w-[40%] h-[42%] lg:h-full p-3.5 flex flex-col min-h-0">
						<SpatialCanvas
							key={activeDomainId}
							ref={spatialRef}
							config={activeCartridge.spatial}
							xColumn={activeCartridge.xColumn}
							xUnit={activeCartridge.xUnit}
							accentColor={activeCartridge.accentColor}
							queryResult={queryResult}
							isLoading={status === "loading" || (!queryResult && isQuerying)}
						/>
					</section>

					<section className="w-full lg:w-[60%] h-[58%] lg:h-full p-3.5 flex flex-col min-h-0">
						<StackedTraces
							traces={activeCartridge.traces}
							xColumn={activeCartridge.xColumn}
							xLabel={activeCartridge.xLabel}
							xUnit={activeCartridge.xUnit}
							queryResult={queryResult}
							onHoverIndex={handleHoverIndex}
							isLoading={status === "loading" || (!queryResult && isQuerying)}
						/>
					</section>
				</main>
			) : (
				<main className="flex-1 min-h-0 flex items-center justify-center p-6">
					<div className="rounded-lg border border-slate-800/80 bg-slate-900/25 px-6 py-5 text-center space-y-1">
						<p className="text-xs font-medium text-slate-300">
							{activeTab.codename} Cartridge
						</p>
						<p className="text-xs font-mono text-slate-500">
							Implemented in Phase 4
						</p>
					</div>
				</main>
			)}

			<GlassCockpit
				key={activeDomainId}
				activeSql={activeSql}
				executedSql={queryResult?.sql ?? null}
				executionTimeMs={latestTimingMs}
				rowCount={queryResult?.rowCount ?? null}
				featureBadge={activeCartridge?.featureBadge ?? "DuckDB-Wasm"}
				accentColor={activeCartridge?.accentColor ?? activeTab.accentColor}
				isCustomSql={customSql !== null}
				queryError={queryError}
				isQuerying={isQuerying}
				onRunCustomSql={(sql) => setCustomSql(sql)}
				onResetCustomSql={() => {
					setCustomSql(null);
					setQueryError(null);
				}}
				onExplain={explainQuery}
			/>
		</div>
	);
}
