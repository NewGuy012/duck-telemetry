/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_WORKBENCH_SETTINGS, type AlertReport, type QueryResult } from "../../types/telemetry";
import { FULL_SLICE } from "../../utils/slice";
import { AlertsModal } from "../AlertsModal";
import { CollapsiblePanel } from "../CollapsiblePanel";
import { ControlBar } from "../ControlBar";
import { EngineersAnalysis } from "../EngineersAnalysis";
import { GlassCockpit } from "../GlassCockpit";
import { Activity } from "../icons";
import { PhaseSpaceCanvas } from "../PhaseSpaceCanvas";
import { PlaybackBar } from "../PlaybackBar";
import { SettingsDropdown } from "../SettingsDropdown";
import { SpatialCanvas } from "../SpatialCanvas";
import { StackedTraces } from "../StackedTraces";
import { findNearestXIndex, isMonotonicAscending } from "../uiHelpers";
import { WorkbenchFooter } from "../WorkbenchFooter";
import { WorkbenchHeader } from "../WorkbenchHeader";
import { WorkbenchModal } from "../WorkbenchModal";

const noop = () => {};
const asyncExplain = async () => ({ plan: "", executionTimeMs: 0 });
const asyncQuery = async (): Promise<QueryResult> => ({ columns: [], columnData: {}, rowCount: 0, executionTimeMs: 0, sql: "" });

describe("UI Components & Canvas Helpers", () => {
	test("renders SpaceX shell, HUD playback bar, spatial switcher, and GlassCockpit cleanly", () => {
		const headerHtml = renderToStaticMarkup(
			createElement(WorkbenchHeader, {
				domains: [{ id: "orbital", name: "Orbital Launch", codename: "LaunchControl", accentColor: "#38bdf8" }],
				activeDomainId: "orbital",
				onSelectDomain: noop,
				settings: DEFAULT_WORKBENCH_SETTINGS,
				onChangeSettings: noop,
				onOpenInfo: noop,
			}),
		);
		expect(headerHtml).toContain("Select Domain:");
		expect(headerHtml).toContain("Orbital Launch");
		expect(headerHtml).toContain("md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");

		const settingsHtml = renderToStaticMarkup(
			createElement(SettingsDropdown, { settings: DEFAULT_WORKBENCH_SETTINGS, onChangeSettings: noop, defaultOpen: true }),
		);
		expect(settingsHtml).toContain("Obsidian");
		expect(settingsHtml).toContain("Cleanroom");
		expect(settingsHtml).toContain("Spatial Colormap");
		expect(settingsHtml).not.toContain("bg-slate-900/95");
		expect(settingsHtml).not.toContain("backdrop-blur");

		const modalHtml = renderToStaticMarkup(
			createElement(WorkbenchModal, {
				onClose: noop,
				engineStatus: "ready",
				duckdbVersion: "v2.0.1",
				latestTimingMs: 16,
				rowCount: 20400,
				activeDomainName: "Orbital Launch",
				activeCodename: "LaunchControl",
				featureBadge: "RANGE Window",
				accentColor: "#38bdf8",
			}),
		);
		expect(modalHtml).toContain("About DuckDB");

		const footerHtml = renderToStaticMarkup(
			createElement(WorkbenchFooter, { engineStatus: "ready", duckdbVersion: "v2.0.1", latestTimingMs: 16, onOpenInfo: noop }),
		);
		expect(footerHtml).toContain("<footer");
		expect(footerHtml).toContain("DuckDB v2.0.1");
		expect(footerHtml).toContain("16.0 ms");

		const panelHtml = renderToStaticMarkup(
			createElement(CollapsiblePanel, {
				titleId: "t",
				eyebrow: "Time Series",
				title: "Telemetry Channels",
				icon: Activity,
				accentColor: "#38bdf8",
				isOpen: true,
				onToggleOpen: noop,
				toggleLabel: "time series",
				actions: createElement("span", null, "4/6"),
			}),
		);
		expect(panelHtml).toContain("Telemetry Channels");
		expect(panelHtml).not.toMatch(/<h2[^>]*class="[^"]*truncate/);
		expect(panelHtml).not.toContain(">Hide<");
		expect(panelHtml).not.toContain(">Show<");
		expect(panelHtml).toContain("self-start");
		expect(panelHtml).toContain("justify-start");

		const collapsedCtrl = renderToStaticMarkup(
			createElement(ControlBar, {
				subtitle: "20,400-row booster ascent",
				accentColor: "#38bdf8",
				controls: [{ id: "maxQLimitKpa", label: "Max-Q Limit", min: 22, max: 44, step: 1, defaultValue: 32, unit: "kPa" }],
				values: { maxQLimitKpa: 32 },
				isOpen: false,
				onToggleOpen: noop,
				onChange: noop,
				onReset: noop,
			}),
		);
		expect(collapsedCtrl).toContain("flex-nowrap items-start justify-between");
		expect(collapsedCtrl).toContain("hidden xl:flex items-center");
		expect(collapsedCtrl).not.toContain(">Show<");

		const playbackEl = createElement(PlaybackBar, {
			timeline: { startIdx: 0, endIdx: 4, timesSec: new Float64Array([0, 10, 20, 30, 45]), totalDurationSec: 45 },
			queryResult: null,
			xColumn: "mission_time_s",
			xUnit: "s",
			accentColor: "#38bdf8",
			hud: {
				clockPrefix: "T+",
				phaseColumn: "flight_phase",
				alertColumn: "is_envelope_alert",
				alertLabel: "ENVELOPE",
				gauges: [{ column: "altitude_km", label: "ALT", unit: "km", min: 0, max: 145 }],
			},
			isPlaying: false,
			hasActiveCursor: false,
			speed: 10,
			loop: false,
			isSliced: true,
			onTogglePlay: noop,
			onRestart: noop,
			onStop: noop,
			onSeekTime: noop,
			onChangeSpeed: noop,
			onToggleLoop: noop,
		});
		const playbackHtml = renderToStaticMarkup(playbackEl);
		expect(playbackHtml).toContain("T+00:45.0");
		expect(playbackHtml).toContain("STANDBY");
		expect(playbackHtml).toContain("NOMINAL");
		expect(playbackHtml).toContain("ALT");
		expect(playbackHtml).toContain("Loop");
		expect(playbackHtml).toContain("100×");
		expect(playbackHtml.indexOf("Restart playback")).toBeLessThan(playbackHtml.indexOf("Play telemetry"));
		expect(playbackHtml.indexOf("Play telemetry")).toBeLessThan(playbackHtml.indexOf("Stop playback"));

		const tracesHtml = renderToStaticMarkup(
			createElement(StackedTraces, {
				traces: [],
				selectedColumns: [],
				onToggleColumn: noop,
				onSelectDefaults: noop,
				onSelectAll: noop,
				xColumn: "mission_time_s",
				xLabel: "Mission Time",
				xUnit: "s",
				accentColor: "#38bdf8",
				queryResult: null,
				sliceWindow: FULL_SLICE,
				isOpen: true,
				onToggleOpen: noop,
				onChangeSlice: noop,
				onHoverIndex: noop,
				footer: playbackEl,
			}),
		);
		expect(tracesHtml).toContain("Telemetry Channels");
		expect(tracesHtml).toContain("T+00:45.0");

		const spatialHtml = renderToStaticMarkup(
			createElement(SpatialCanvas, {
				config: {
					title: "Booster Trajectory",
					xColumn: "downrange_km",
					yColumn: "altitude_km",
					defaultColorColumn: "dynamic_pressure_kpa",
					flagColumn: "is_envelope_alert",
					flagLabel: "envelope alerts",
					colorOptions: [{ column: "dynamic_pressure_kpa", label: "Q", unit: "kPa", scale: "sequential" }],
				},
				scatterConfig: {
					title: "Flight Envelope",
					xColumn: "velocity_mps",
					xLabel: "Velocity",
					xUnit: "m/s",
					yColumn: "altitude_km",
					yLabel: "Altitude",
					yUnit: "km",
					colorColumn: "dynamic_pressure_kpa",
					colorScale: "sequential",
				},
				xColumn: "mission_time_s",
				xLabel: "Mission Time",
				xUnit: "s",
				accentColor: "#38bdf8",
				queryResult: {
					columns: ["mission_time_s", "downrange_km", "altitude_km", "velocity_mps", "dynamic_pressure_kpa", "is_envelope_alert"],
					columnData: {
						mission_time_s: new Float64Array([0, 1]),
						downrange_km: new Float64Array([0, 1]),
						altitude_km: new Float64Array([0, 2]),
						velocity_mps: new Float64Array([10, 20]),
						dynamic_pressure_kpa: new Float64Array([15, 35]),
						is_envelope_alert: new Float64Array([0, 1]),
					},
					rowCount: 2,
					executionTimeMs: 1,
					sql: "SELECT 1",
				},
				isOpen: true,
				onToggleOpen: noop,
			}),
		);
		expect(spatialHtml).toContain("View:");
		expect(spatialHtml).toContain("Trajectory");
		expect(spatialHtml).toContain("Envelope");
		expect(spatialHtml).toContain("Split");
		expect(spatialHtml).toContain("flex justify-center");
		expect(spatialHtml).toContain("1 envelope alerts");
		expect(spatialHtml.indexOf("View:")).toBeLessThan(spatialHtml.indexOf("Spatial projection mode"));
		expect(spatialHtml.indexOf("Spatial projection mode")).toBeLessThan(spatialHtml.indexOf("1 envelope alerts"));
		expect(spatialHtml.indexOf("1 envelope alerts")).toBeLessThan(spatialHtml.indexOf("Color spatial trajectory by metric"));

		const phaseHtml = renderToStaticMarkup(
			createElement(PhaseSpaceCanvas, {
				config: {
					title: "Flight Envelope",
					xColumn: "velocity_mps",
					xLabel: "Velocity",
					xUnit: "m/s",
					yColumn: "altitude_km",
					yLabel: "Altitude",
					yUnit: "km",
					colorColumn: "dynamic_pressure_kpa",
					colorScale: "sequential",
				},
				xColumn: "mission_time_s",
				accentColor: "#38bdf8",
				queryResult: null,
			}),
		);
		expect(phaseHtml).toContain("Flight Envelope");

		const cockpitHtml = renderToStaticMarkup(
			createElement(GlassCockpit, {
				activeSql: "SELECT 1",
				executedSql: "SELECT 1",
				queryResult: null,
				exploratoryResult: { columns: ["phase", "cnt"], columnData: { phase: ["Max-Q"], cnt: new Float64Array([10]) }, rowCount: 1, executionTimeMs: 2.5, sql: "SELECT 'Max-Q' AS phase, 10 AS cnt" },
				exploratoryRevision: 1,
				executionTimeMs: 2.5,
				rowCount: 1,
				featureBadge: "RANGE Window",
				accentColor: "#38bdf8",
				isCustomSql: true,
				sqlRevision: 0,
				queryError: null,
				isQuerying: false,
				isOpen: true,
				sqlPresets: [{ id: "p1", label: "Phase Matrix", badge: "GROUP BY", sql: "SELECT 1" }],
				onToggleOpen: noop,
				onRunCustomSql: noop,
				onResetCustomSql: noop,
				onExplain: asyncExplain,
				onRunAuxQuery: asyncQuery,
			}),
		);
		expect(cockpitHtml).toContain("Live SQL");
		expect(cockpitHtml).toContain("Results");
		expect(cockpitHtml).toContain("SUMMARIZE");
		expect(cockpitHtml).toContain("Schema");
		expect(cockpitHtml).toContain("EXPLAIN");
		expect(cockpitHtml).toContain("Tabular · Charts Live");
		expect(cockpitHtml).toContain("Phase Matrix");
	});

	test("renders Engineer's Analysis KPIs/scope toggle and AlertsModal states", () => {
		const analysisHtml = renderToStaticMarkup(
			createElement(EngineersAnalysis, {
				analysis: {
					kpis: [{ id: "k1", label: "Booster Apogee", value: "142.0 km", tone: "positive" }],
					insights: [{ id: "i1", title: "Max-Q Peak", severity: "warning", metricBadge: "37.8 kPa", startX: 50, endX: 86, peakIndex: 10, issue: "Peak aero load.", solutions: "Deepen bucket." }],
				},
				analysisScope: "slice",
				onChangeScope: noop,
				queryResult: null,
				xColumn: "mission_time_s",
				xUnit: "s",
				accentColor: "#38bdf8",
				sliceWindow: { startPct: 20, endPct: 60 },
				isOpen: true,
				onToggleOpen: noop,
				onChangeSlice: noop,
				onHoverIndex: noop,
			}),
		);
		expect(analysisHtml).toContain("Booster Apogee");
		expect(analysisHtml).toContain("Active Slice");
		expect(analysisHtml).toContain("Max-Q Peak");

		const report: AlertReport = {
			title: "Launch Envelope Alerts",
			ruleSummary: "Q >= 32 kPa",
			totalFlaggedPoints: 58,
			categories: [{ id: "max-q", label: "Max-Q Limit", description: "Dynamic pressure limit.", severity: "warning" }],
			alerts: [{
				id: "a1", categoryId: "max-q", categoryLabel: "Max-Q Limit", title: "Max-Q Exceedance", severity: "warning",
				pointCount: 58, startX: 60, endX: 76, focusStartX: 46, focusEndX: 90, peakIndex: 2700, metricBadge: "37.8 kPa",
				thresholdLabel: "Q >= 32 kPa", telemetryFacts: [{ label: "Phase", value: "Max-Q" }],
				explanation: "Peaked at 37.8 kPa.", cause: "Transonic aero load.", recommendation: "Deepen bucket.",
			}],
		};
		const modalHtml = renderToStaticMarkup(
			createElement(AlertsModal, {
				report,
				flagLabel: "envelope alerts",
				xUnit: "s",
				accentColor: "#38bdf8",
				activeSliceRange: { startVal: 50, endVal: 90 },
				onResetSlice: noop,
				onFocusAlert: noop,
				onClose: noop,
			}),
		);
		expect(modalHtml).toContain('role="dialog"');
		expect(modalHtml).toContain("58 envelope alerts");
		expect(modalHtml).toContain("Focus on Map &amp; Traces");
		expect(modalHtml).toContain("Show All");
	});

	test("handles sorted and unsorted/descending X arrays safely", () => {
		const asc = [0, 10, 20, 30];
		expect(isMonotonicAscending(asc, asc.length)).toBe(true);
		expect(findNearestXIndex(asc, 18, asc.length, true)).toBe(2);

		const desc = [30, 20, 10, 0];
		expect(isMonotonicAscending(desc, desc.length)).toBe(false);
		expect(findNearestXIndex(desc, 11, desc.length, false)).toBe(2);
	});
});
