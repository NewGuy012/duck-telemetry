/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_WORKBENCH_SETTINGS, type AlertReport } from "../../types/telemetry";
import { FULL_SLICE } from "../../utils/slice";
import { AlertsModal } from "../AlertsModal";
import { CollapsiblePanel } from "../CollapsiblePanel";
import { ControlBar } from "../ControlBar";
import { EngineersAnalysis } from "../EngineersAnalysis";
import { Activity } from "../icons";
import { PlaybackBar } from "../PlaybackBar";
import { SettingsDropdown } from "../SettingsDropdown";
import { StackedTraces } from "../StackedTraces";
import { findNearestXIndex, isMonotonicAscending } from "../uiHelpers";
import { WorkbenchFooter } from "../WorkbenchFooter";
import { WorkbenchHeader } from "../WorkbenchHeader";
import { WorkbenchModal } from "../WorkbenchModal";

const noop = () => {};

describe("UI Components & Canvas Helpers", () => {
	test("renders panel headers, controls, and playback bar cleanly", () => {
		const headerHtml = renderToStaticMarkup(
			createElement(WorkbenchHeader, {
				domains: [
					{ id: "ev", name: "EV Battery", codename: "ThermalLab", accentColor: "#34d399" },
				],
				activeDomainId: "ev",
				onSelectDomain: noop,
				settings: DEFAULT_WORKBENCH_SETTINGS,
				onChangeSettings: noop,
				onOpenInfo: noop,
			}),
		);
		expect(headerHtml).toContain("Select Domain:");
		expect(headerHtml).toContain("EV Battery");
		expect(headerHtml).not.toContain("hidden xl:inline");
		expect(headerHtml).not.toContain("DuckDB v2.0.1");

		const settingsHtml = renderToStaticMarkup(
			createElement(SettingsDropdown, {
				settings: DEFAULT_WORKBENCH_SETTINGS,
				onChangeSettings: noop,
				defaultOpen: true,
			}),
		);
		expect(settingsHtml).toContain("Settings");
		expect(settingsHtml).toContain("Reset");
		expect(settingsHtml).toContain("Spatial Colormap");
		expect(settingsHtml).not.toContain("Workbench Settings");
		expect(settingsHtml).not.toContain("Customize theme, typography scale");

		const modalHtml = renderToStaticMarkup(
			createElement(WorkbenchModal, {
				onClose: noop,
				engineStatus: "ready",
				duckdbVersion: "v2.0.1",
				latestTimingMs: 16,
				rowCount: 10000,
				activeDomainName: "EV Battery",
				activeCodename: "ThermalLab",
				featureBadge: "Window AVG",
				accentColor: "#34d399",
			}),
		);
		expect(modalHtml).toContain("About DuckDB");
		expect(modalHtml).not.toContain('role="tab"');

		const footerHtml = renderToStaticMarkup(
			createElement(WorkbenchFooter, {
				engineStatus: "ready",
				duckdbVersion: "v2.0.1",
				latestTimingMs: 16,
				onOpenInfo: noop,
			}),
		);
		expect(footerHtml).toContain("<footer");
		expect(footerHtml).toContain("justify-end");
		expect(footerHtml).toContain("DuckDB v2.0.1");
		expect(footerHtml).toContain("16.0 ms");

		const panelHtml = renderToStaticMarkup(
			createElement(CollapsiblePanel, {
				titleId: "t",
				eyebrow: "Time Series",
				title: "Telemetry Channels",
				icon: Activity,
				accentColor: "#34d399",
				isOpen: true,
				onToggleOpen: noop,
				toggleLabel: "time series",
			}),
		);
		expect(panelHtml).toContain("Telemetry Channels");
		expect(panelHtml).not.toMatch(/<h2[^>]*class="[^"]*truncate/);

		const controlHtml = renderToStaticMarkup(
			createElement(ControlBar, {
				subtitle: "50,000-row hilly drive cycle",
				accentColor: "#34d399",
				controls: [
					{ id: "bucketSeconds", label: "Downsample", min: 1, max: 30, step: 1, defaultValue: 5, unit: "s" },
				],
				values: { bucketSeconds: 5 },
				isOpen: true,
				onToggleOpen: noop,
				onChange: noop,
				onReset: noop,
			}),
		);
		expect(controlHtml).toContain("50,000-row hilly drive cycle");
		expect(controlHtml).toContain("grid grid-cols-1 sm:grid-cols-2");

		const collapsedControlHtml = renderToStaticMarkup(
			createElement(ControlBar, {
				subtitle: "50,000-row hilly drive cycle",
				accentColor: "#34d399",
				controls: [
					{ id: "bucketSeconds", label: "Downsample", min: 1, max: 30, step: 1, defaultValue: 5, unit: "s" },
				],
				values: { bucketSeconds: 5 },
				isOpen: false,
				onToggleOpen: noop,
				onChange: noop,
				onReset: noop,
			}),
		);
		expect(collapsedControlHtml).toContain("Show");
		expect(collapsedControlHtml).toContain("flex-nowrap items-center justify-between");
		expect(collapsedControlHtml).toContain("hidden xl:flex items-center");

		const playbackEl = createElement(PlaybackBar, {
			embedded: true,
			timeline: {
				startIdx: 0,
				endIdx: 4,
				timesSec: new Float64Array([0, 10, 20, 30, 45]),
				totalDurationSec: 45,
			},
			queryResult: null,
			xColumn: "bucket_s",
			xUnit: "s",
			accentColor: "#34d399",
			isPlaying: false,
			hasActiveCursor: false,
			speed: 1,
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
		expect(playbackHtml).toContain("00:45.0");
		expect(playbackHtml).toContain('aria-valuenow="0"');
		expect(playbackHtml).toContain("Slice");
		expect(playbackHtml).toContain("<select");
		expect(playbackHtml).toContain('aria-label="Playback speed"');
		expect(playbackHtml).toContain("100×");
		expect(playbackHtml).toContain("border-t border-slate-800/80");

		const tracesHtml = renderToStaticMarkup(
			createElement(StackedTraces, {
				traces: [],
				selectedColumns: [],
				onToggleColumn: noop,
				onSelectDefaults: noop,
				onSelectAll: noop,
				xColumn: "bucket_s",
				xLabel: "Time",
				xUnit: "s",
				accentColor: "#34d399",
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
		expect(tracesHtml).toContain("Telemetry real-time playback");
		expect(tracesHtml).toContain("100×");
	});

	test("renders Engineer's Analysis KPIs/scope toggle and AlertsModal states", () => {
		const analysisHtml = renderToStaticMarkup(
			createElement(EngineersAnalysis, {
				analysis: {
					kpis: [{ id: "k1", label: "Net Energy", value: "+12.4 kWh", tone: "positive" }],
					insights: [
						{
							id: "i1",
							title: "Thermal Hotspot",
							severity: "critical",
							metricBadge: "44.0 °C",
							startX: 1600,
							endX: 1950,
							peakIndex: 10,
							issue: "Exceeded threshold.",
							solutions: "Pre-cool loop.",
						},
					],
				},
				analysisScope: "slice",
				onChangeScope: noop,
				queryResult: null,
				xColumn: "bucket_s",
				xUnit: "s",
				accentColor: "#34d399",
				sliceWindow: { startPct: 20, endPct: 60 },
				isOpen: true,
				onToggleOpen: noop,
				onChangeSlice: noop,
				onHoverIndex: noop,
			}),
		);
		expect(analysisHtml).toContain("Net Energy");
		expect(analysisHtml).toContain("Active Slice");
		expect(analysisHtml).toContain("Thermal Hotspot");

		const emptyAnalysis = renderToStaticMarkup(
			createElement(EngineersAnalysis, {
				analysis: { kpis: [], insights: [] },
				analysisScope: "slice",
				onChangeScope: noop,
				queryResult: null,
				xColumn: "bucket_s",
				xUnit: "s",
				accentColor: "#34d399",
				sliceWindow: FULL_SLICE,
				isOpen: true,
				onToggleOpen: noop,
				onChangeSlice: noop,
				onHoverIndex: noop,
			}),
		);
		expect(emptyAnalysis).toContain("No points of interest detected");

		const report: AlertReport = {
			title: "EV Thermal Alerts",
			ruleSummary: "cell_temp_c >= 42 °C",
			totalFlaggedPoints: 58,
			categories: [
				{ id: "hot", label: "Hot Regen", description: "Charging hot cells.", severity: "warning" },
			],
			alerts: [
				{
					id: "a1",
					categoryId: "hot",
					categoryLabel: "Hot Regen",
					title: "Hot-Cell Regen",
					severity: "warning",
					pointCount: 58,
					startX: 3580,
					endX: 3865,
					focusStartX: 3460,
					focusEndX: 3985,
					peakIndex: 750,
					metricBadge: "44.0 °C",
					thresholdLabel: ">= 42 °C",
					telemetryFacts: [{ label: "Buckets", value: "58" }],
					explanation: "Peaked at 44.0 °C.",
					cause: "Descent regen.",
					recommendation: "Taper regen.",
				},
			],
		};
		const modalHtml = renderToStaticMarkup(
			createElement(AlertsModal, {
				report,
				flagLabel: "thermal alerts",
				xUnit: "s",
				accentColor: "#34d399",
				activeSliceRange: { startVal: 1500, endVal: 4000 },
				onResetSlice: noop,
				onFocusAlert: noop,
				onClose: noop,
			}),
		);
		expect(modalHtml).toContain('role="dialog"');
		expect(modalHtml).toContain("58 thermal alerts");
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
