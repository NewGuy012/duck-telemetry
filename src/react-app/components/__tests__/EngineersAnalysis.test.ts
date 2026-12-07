/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FULL_SLICE } from "../../utils/slice";
import { EngineersAnalysis } from "../EngineersAnalysis";

describe("EngineersAnalysis Component", () => {
	test("renders KPI summary strip, scope toggle when sliced, and insights", () => {
		const html = renderToStaticMarkup(
			createElement(EngineersAnalysis, {
				analysis: {
					kpis: [
						{
							id: "ev-kpi-net",
							label: "Slice Net Energy",
							value: "+12.40 kWh",
							detail: "Net battery draw",
							tone: "neutral",
						},
						{
							id: "ev-kpi-regen",
							label: "Regen Recovered",
							value: "2.35 kWh",
							detail: "15.9% of gross draw",
							tone: "positive",
						},
					],
					insights: [
						{
							id: "ev-thermal-0",
							title: "Primary Cell Thermal Hotspot",
							severity: "critical",
							metricBadge: "44.0 °C (alert 42 °C)",
							startX: 1600,
							endX: 1950,
							peakIndex: 350,
							issue: "Peak temp exceeded threshold.",
							solutions: "Pre-cool loop ahead of climbs.",
						},
					],
				},
				analysisScope: "slice",
				onChangeScope: () => {},
				queryResult: null,
				xColumn: "bucket_s",
				xUnit: "s",
				accentColor: "#34d399",
				sliceWindow: { startPct: 20, endPct: 60 },
				isOpen: true,
				onToggleOpen: () => {},
				onChangeSlice: () => {},
				onHoverIndex: () => {},
			}),
		);

		expect(html).toContain("Slice Net Energy");
		expect(html).toContain("+12.40 kWh");
		expect(html).toContain("Regen Recovered");
		expect(html).toContain("Active Slice");
		expect(html).toContain("Full Run");
		expect(html).toContain("Primary Cell Thermal Hotspot");
	});

	test("renders empty fallback when no insights or KPIs exist", () => {
		const html = renderToStaticMarkup(
			createElement(EngineersAnalysis, {
				analysis: { kpis: [], insights: [] },
				analysisScope: "slice",
				onChangeScope: () => {},
				queryResult: null,
				xColumn: "bucket_s",
				xUnit: "s",
				accentColor: "#34d399",
				sliceWindow: FULL_SLICE,
				isOpen: true,
				onToggleOpen: () => {},
				onChangeSlice: () => {},
				onHoverIndex: () => {},
			}),
		);

		expect(html).toContain("No points of interest detected for current query columns.");
	});
});
