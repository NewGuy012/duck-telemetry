import { useMemo, useState } from "react";
import { ChevronUp, Terminal } from "lucide-react";
import { useDuckDB } from "./db/useDuckDB";
import { ControlBar } from "./components/ControlBar";
import {
	WorkbenchHeader,
	type DomainTabItem,
} from "./components/WorkbenchHeader";
import type { ControlDef, DomainId } from "./types/telemetry";

const SHELL_DOMAINS: Array<
	DomainTabItem & { subtitle: string; controls: ControlDef[] }
> = [
	{
		id: "motorsport",
		name: "Motorsport",
		codename: "PitWall SQL",
		accentColor: "#22d3ee",
		subtitle: "Asymmetric closed-loop GP telemetry · ASOF JOIN lap delta",
		controls: [
			{
				id: "brakeThreshold",
				label: "Brake Threshold",
				min: 0.2,
				max: 0.95,
				step: 0.05,
				defaultValue: 0.65,
				format: (v) => `${Math.round(v * 100)}%`,
			},
			{
				id: "smoothWindow",
				label: "Smoothing",
				min: 1,
				max: 25,
				step: 2,
				defaultValue: 5,
				unit: "pts",
			},
		],
	},
	{
		id: "aerospace",
		name: "Aerospace",
		codename: "FlightDeck",
		accentColor: "#818cf8",
		subtitle: "30,000-row flight log · Rolling phase & anomaly classification",
		controls: [
			{
				id: "gForceLimit",
				label: "G-Load Limit",
				min: 1.2,
				max: 2.5,
				step: 0.05,
				defaultValue: 1.55,
				unit: "G",
			},
			{
				id: "egtLimit",
				label: "EGT Limit",
				min: 720,
				max: 900,
				step: 10,
				defaultValue: 810,
				unit: "°C",
			},
		],
	},
	{
		id: "ev",
		name: "EV Battery",
		codename: "ThermalLab",
		accentColor: "#34d399",
		subtitle: "50,000-row hilly drive cycle · Time-bucketed energy & regen",
		controls: [
			{
				id: "bucketSeconds",
				label: "Resolution",
				min: 1,
				max: 30,
				step: 1,
				defaultValue: 5,
				unit: "s",
			},
			{
				id: "tempAlertC",
				label: "Temp Alert",
				min: 32,
				max: 50,
				step: 1,
				defaultValue: 42,
				unit: "°C",
			},
		],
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
	const { status, version, versionTimingMs, initError } = useDuckDB();
	const [activeDomainId, setActiveDomainId] = useState<DomainId>("motorsport");
	const [drawerOpen, setDrawerOpen] = useState(false);

	const activeDomain = useMemo(
		() =>
			SHELL_DOMAINS.find((d) => d.id === activeDomainId) ?? SHELL_DOMAINS[0],
		[activeDomainId],
	);

	const [params, setParams] = useState<Record<string, number>>(() =>
		getDefaultParams(activeDomain.controls),
	);

	const handleSelectDomain = (id: DomainId) => {
		setActiveDomainId(id);
		const next = SHELL_DOMAINS.find((d) => d.id === id) ?? SHELL_DOMAINS[0];
		setParams(getDefaultParams(next.controls));
	};

	return (
		<div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-950 text-slate-100">
			<WorkbenchHeader
				domains={SHELL_DOMAINS}
				activeDomainId={activeDomainId}
				onSelectDomain={handleSelectDomain}
				engineStatus={status}
				duckdbVersion={version}
				latestTimingMs={versionTimingMs}
			/>

			<ControlBar
				subtitle={activeDomain.subtitle}
				accentColor={activeDomain.accentColor}
				controls={activeDomain.controls}
				values={params}
				onChange={(id, value) =>
					setParams((prev) => ({ ...prev, [id]: value }))
				}
				onReset={() => setParams(getDefaultParams(activeDomain.controls))}
			/>

			{initError && (
				<div className="border-b border-rose-500/30 bg-rose-950/40 px-4 py-2 text-xs text-rose-200 font-mono">
					DuckDB-Wasm initialization error: {initError}
				</div>
			)}

			{/* 40% / 60% Main Workspace */}
			<main className="flex-1 min-h-0 flex flex-col lg:flex-row divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
				<section className="w-full lg:w-[40%] h-[42%] lg:h-full p-4 flex flex-col">
					<div className="flex-1 rounded-lg border border-slate-800/80 bg-slate-900/25 flex items-center justify-center p-6">
						<div className="text-center space-y-1">
							<p className="text-xs font-medium uppercase tracking-wider text-slate-400">
								Spatial Canvas
							</p>
							<p className="text-xs text-slate-500 font-mono">
								{activeDomain.codename} · 2D Trajectory Projection
							</p>
						</div>
					</div>
				</section>

				<section className="w-full lg:w-[60%] h-[58%] lg:h-full p-4 flex flex-col">
					<div className="flex-1 rounded-lg border border-slate-800/80 bg-slate-900/25 flex items-center justify-center p-6">
						<div className="text-center space-y-1">
							<p className="text-xs font-medium uppercase tracking-wider text-slate-400">
								Stacked Traces
							</p>
							<p className="text-xs text-slate-500 font-mono">
								Synchronized Crosshair Channels
							</p>
						</div>
					</div>
				</section>
			</main>

			{/* Collapsible Glass Cockpit Placeholder */}
			<footer className="shrink-0 border-t border-slate-800/80 bg-slate-950">
				<button
					type="button"
					onClick={() => setDrawerOpen((o) => !o)}
					className="w-full h-9 px-4 flex items-center justify-between text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
				>
					<span className="inline-flex items-center gap-2 font-mono">
						<Terminal className="h-3.5 w-3.5 text-slate-500" />
						<span>Glass Cockpit</span>
						<span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400">
							{version ?? "DuckDB-Wasm"}
						</span>
					</span>
					<ChevronUp
						className={`h-3.5 w-3.5 transition-transform ${
							drawerOpen ? "rotate-180" : ""
						}`}
					/>
				</button>

				{drawerOpen && (
					<div className="h-36 border-t border-slate-800/80 bg-slate-900/30 px-4 py-3 font-mono text-xs text-slate-400">
						SELECT version() AS version;
					</div>
				)}
			</footer>
		</div>
	);
}
