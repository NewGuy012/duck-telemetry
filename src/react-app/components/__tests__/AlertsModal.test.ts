/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AlertReport } from "../../types/telemetry";
import { AlertsModal } from "../AlertsModal";

describe("AlertsModal Component", () => {
	test("renders categorized alerts, explanations, telemetry facts, and slice controls", () => {
		const report: AlertReport = {
			title: "EV Thermal Alerts",
			ruleSummary: "Flagged when bucket peak cell_temp_c >= 42 °C (5s buckets)",
			totalFlaggedPoints: 127,
			categories: [
				{
					id: "regen-while-hot",
					label: "High-Temp Regen Charging",
					description: "Regenerative charging into hot cells.",
					severity: "warning",
				},
				{
					id: "climb-discharge",
					label: "Climb-Load Joule Heating",
					description: "Sustained climb current heating.",
					severity: "warning",
				},
			],
			alerts: [
				{
					id: "ev-alert-0",
					categoryId: "regen-while-hot",
					categoryLabel: "High-Temp Regen Charging",
					title: "Hot-Cell Regenerative Braking",
					severity: "warning",
					pointCount: 58,
					startX: 3580,
					endX: 3865,
					focusStartX: 3460,
					focusEndX: 3985,
					peakIndex: 750,
					metricBadge: "44.0 °C (+2.0 °C)",
					thresholdLabel: "Threshold: cell_temp_c >= 42 °C",
					telemetryFacts: [
						{ label: "Buckets", value: "58" },
						{ label: "Avg Power", value: "-45.8 kW" },
					],
					explanation: "58 time buckets peaked at 44.0 °C.",
					cause: "Steep descent drives regenerative charging into hot cells.",
					recommendation: "Taper regen kW above 40 °C.",
				},
				{
					id: "ev-alert-1",
					categoryId: "climb-discharge",
					categoryLabel: "Climb-Load Joule Heating",
					title: "Climb-Load Discharge Heating",
					severity: "warning",
					pointCount: 69,
					startX: 2640,
					endX: 2725,
					focusStartX: 2520,
					focusEndX: 2845,
					peakIndex: 535,
					metricBadge: "42.7 °C (+0.7 °C)",
					thresholdLabel: "Threshold: cell_temp_c >= 42 °C",
					telemetryFacts: [{ label: "Buckets", value: "69" }],
					explanation: "69 time buckets peaked at 42.7 °C.",
					cause: "Sustained uphill current draw drives I²R heating.",
					recommendation: "Pre-cool battery loop before steep climbs.",
				},
			],
		};

		const html = renderToStaticMarkup(
			createElement(AlertsModal, {
				report,
				flagLabel: "thermal alerts",
				flagColor: "#f43f5e",
				xUnit: "s",
				accentColor: "#34d399",
				activeSliceRange: { startVal: 1500, endVal: 4000 },
				onResetSlice: () => {},
				onFocusAlert: () => {},
				onClose: () => {},
			}),
		);

		expect(html).toContain('role="dialog"');
		expect(html).toContain("EV Thermal Alerts");
		expect(html).toContain("127 thermal alerts");
		expect(html).toContain("2 events");
		expect(html).toContain("High-Temp Regen Charging");
		expect(html).toContain("Climb-Load Joule Heating");
		expect(html).toContain("Hot-Cell Regenerative Braking");
		expect(html).toContain("58 time buckets peaked at 44.0 °C.");
		expect(html).toContain("Steep descent drives regenerative charging into hot cells.");
		expect(html).toContain("Taper regen kW above 40 °C.");
		expect(html).toContain("Focus on Map &amp; Traces");
		expect(html).toContain("Show All");
	});

	test("renders empty fallback state gracefully when no alerts match", () => {
		const emptyReport: AlertReport = {
			title: "Flight Anomaly Alerts",
			ruleSummary: "Flagged when |g_force - 1.0| > 0.55 G",
			totalFlaggedPoints: 0,
			categories: [],
			alerts: [],
		};

		const html = renderToStaticMarkup(
			createElement(AlertsModal, {
				report: emptyReport,
				flagLabel: "anomalies",
				xUnit: "s",
				accentColor: "#818cf8",
				onFocusAlert: () => {},
				onClose: () => {},
			}),
		);

		expect(html).toContain("Flight Anomaly Alerts");
		expect(html).toContain("No active alerts match the current thresholds or filters.");
	});
});
