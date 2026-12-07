/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CARTRIDGES, getCartridgeById } from "../index";
import {
	analyzeCartridgeAlerts,
	collectFlagEpisodes,
	findExtremeWindow,
	findFlagClusters,
	getDefaultParams,
	resolveParams,
} from "../analysisHelpers";
import {
	buildLegendGradient,
	COLORMAP_OPTIONS,
	computeScaleBounds,
	interpolateScale,
	normalizeValue,
} from "../../utils/colorScales";
import {
	getAxisBounds,
	isSliceActive,
	rangeToSliceWindow,
	sliceWindowToRange,
} from "../../utils/slice";
import {
	isReadOnlyStatement,
	prepareExplainSql,
	tokenizeSql,
} from "../../utils/sqlHighlight";

describe("TelemetrySQL Cartridges", () => {
	test("registers all three domain cartridges with unique valid schemas", () => {
		const ids = CARTRIDGES.map((c) => c.id);
		expect(ids).toEqual(["motorsport", "aerospace", "ev"]);

		for (const cartridge of CARTRIDGES) {
			expect(cartridge.initSql.length).toBeGreaterThan(100);
			expect(cartridge.traces.length).toBeGreaterThanOrEqual(8);
			expect(cartridge.spatial.colorOptions.length).toBeGreaterThanOrEqual(2);
			expect(
				cartridge.traces.filter((t) => t.defaultVisible !== false).length,
			).toBeGreaterThanOrEqual(3);

			const sql = cartridge.buildQuery(getDefaultParams(cartridge.controls));
			for (const trace of cartridge.traces) expect(sql).toContain(trace.column);
			for (const opt of cartridge.spatial.colorOptions) {
				expect(sql).toContain(opt.column);
			}
			expect(
				cartridge.spatial.colorOptions.some(
					(o) => o.column === cartridge.spatial.defaultColorColumn,
				),
			).toBe(true);

			for (const ctrl of cartridge.controls) {
				expect(ctrl.min).toBeLessThan(ctrl.max);
				expect(ctrl.step).toBeGreaterThan(0);
				expect(ctrl.defaultValue).toBeGreaterThanOrEqual(ctrl.min);
				expect(ctrl.defaultValue).toBeLessThanOrEqual(ctrl.max);
			}
		}
	});

	test("builds domain-specific SQL and clamps invalid or out-of-range params", () => {
		const ms = getCartridgeById("motorsport");
		expect(ms.buildQuery({ brakeThreshold: 80, smoothWindow: 9 })).toContain(
			"ROWS BETWEEN 4 PRECEDING AND 4 FOLLOWING",
		);
		expect(
			ms.buildQuery({ brakeThreshold: Number.NaN, smoothWindow: 999 }),
		).toContain("ROWS BETWEEN 12 PRECEDING AND 12 FOLLOWING");

		const aero = getCartridgeById("aerospace");
		expect(aero.initSql).toContain("generate_series(0, 29999)");
		expect(aero.buildQuery({ gForceLimit: 1.75, egtLimit: 840 })).toContain("0.75");

		const ev = getCartridgeById("ev");
		expect(ev.initSql).toContain("generate_series(0, 49999)");
		expect(ev.buildQuery({ bucketSeconds: 10, tempAlertC: 44 })).toContain(
			"FLOOR(time_s / 10.0) * 10.0",
		);

		const clamped = resolveParams(ev.controls, {
			bucketSeconds: -5,
			tempAlertC: Number.POSITIVE_INFINITY,
		});
		expect(clamped).toEqual({
			bucketSeconds: 1,
			tempAlertC: 42,
			packCapacityKwh: 75,
			powerLimitKw: 65,
		});
	});
});

describe("SQL Highlighter & Safety Guards", () => {
	test("preserves exact SQL round-trip, validates single statements, and enforces read-only", () => {
		const sample = `-- comment\nSELECT AVG(speed_kph), 'Cruise' AS phase FROM lap_a WHERE brake >= 65;`;
		const tokens = tokenizeSql(sample);
		expect(tokens.map((t) => t.text).join("")).toBe(sample);
		expect(tokens.some((t) => t.type === "comment")).toBe(true);
		expect(tokens.some((t) => t.type === "keyword" && t.text === "SELECT")).toBe(
			true,
		);
		expect(tokens.some((t) => t.type === "function" && t.text === "AVG")).toBe(
			true,
		);

		expect(prepareExplainSql("-- leading\nSELECT 1;")).toBe(
			"EXPLAIN -- leading\nSELECT 1",
		);
		expect(prepareExplainSql("EXPLAIN SELECT 1;")).toBe("EXPLAIN SELECT 1");
		expect(() => prepareExplainSql("SELECT 1; DROP TABLE lap_a")).toThrow();

		expect(isReadOnlyStatement("WITH x AS (SELECT 1) SELECT * FROM x;")).toBe(
			true,
		);
		expect(isReadOnlyStatement("-- test\nEXPLAIN SELECT 1")).toBe(true);
		expect(isReadOnlyStatement("DROP TABLE lap_a")).toBe(false);
		expect(isReadOnlyStatement("SELECT 1; DELETE FROM lap_a")).toBe(false);
		expect(isReadOnlyStatement("COPY lap_a TO 'out.parquet'")).toBe(false);
	});
});

describe("Color Scales & Slice Helpers", () => {
	test("computes sequential/diverging color scales and slice conversions", () => {
		expect(computeScaleBounds([10, 50, Number.NaN, 20], "sequential")).toEqual({
			min: 10,
			max: 50,
		});
		expect(computeScaleBounds([-0.25, 0.8], "diverging")).toEqual({
			min: -0.8,
			max: 0.8,
		});
		expect(normalizeValue(0, -0.8, 0.8)).toBeCloseTo(0.5, 6);

		for (const opt of COLORMAP_OPTIONS) {
			expect(interpolateScale(0.25, "sequential", opt.id)).toMatch(
				/^rgb\(\d+,\d+,\d+\)$/,
			);
			expect(interpolateScale(0.5, "diverging", opt.id)).toBe(
				"rgb(148,163,184)",
			);
			expect(buildLegendGradient("sequential", opt.id)).toContain(
				"linear-gradient",
			);
		}

		expect(getAxisBounds([10, 30, 50], 3)).toEqual({ xMin: 10, xMax: 50 });
		const slice = rangeToSliceWindow(20, 40, 10, 50);
		expect(slice).toEqual({ startPct: 25, endPct: 75 });
		expect(isSliceActive(slice)).toBe(true);
		expect(sliceWindowToRange(slice, 10, 50)).toEqual({
			startVal: 20,
			endVal: 40,
		});
	});
});

describe("Engineer's Analysis Helpers & Cartridge Insights", () => {
	test("groups flagged clusters, finds extremes, and produces valid insights", () => {
		const x = [0, 10, 20, 30, 100, 110, 200];
		const flags = [0, 1, 1, 0, 1, 1, 0];
		const vals = [10, 70, 82, 20, 90, 95, 15];

		const clusters = findFlagClusters(x, flags, vals, x.length, 15, 5, "max");
		expect(clusters.length).toBe(2);
		expect(clusters[0].peakValue).toBe(95);
		expect(clusters[0].startX).toBe(95);
		expect(clusters[0].endX).toBe(115);

		const minWin = findExtremeWindow(x, vals, x.length, "min", 15);
		expect(minWin?.peakIndex).toBe(0);

		for (const cartridge of CARTRIDGES) {
			const cols: Record<string, number[]> = {
				[cartridge.xColumn]: [0, 500, 1000, 1800, 2900],
			};
			for (const trace of cartridge.traces) {
				cols[trace.column] = [10, 85, -20, 95, 50];
				if (trace.flagColumn) cols[trace.flagColumn] = [0, 0, 0, 1, 0];
			}
			if (cartridge.spatial.flagColumn) {
				cols[cartridge.spatial.flagColumn] = [0, 0, 0, 1, 0];
			}

			const insights =
				cartridge.analyzeResults?.(
					{
						columns: Object.keys(cols),
						columnData: cols,
						rowCount: 5,
						executionTimeMs: 1,
						sql: "",
					},
					getDefaultParams(cartridge.controls),
				) ?? [];
			expect(insights.length).toBeGreaterThanOrEqual(2);
			for (const item of insights) {
				expect(item.title.length).toBeGreaterThan(0);
				expect(item.startX).toBeLessThan(item.endX);
			}
		}
	});
});

describe("Cloudflare Worker & Cartridge Isolation Guardrails", () => {
	test("src/worker/ never imports @duckdb/duckdb-wasm", () => {
		const workerDir = resolve(import.meta.dir, "../../../worker");
		const files = readdirSync(workerDir).filter((f) => f.endsWith(".ts"));
		expect(files.length).toBeGreaterThan(0);
		for (const file of files) {
			const content = readFileSync(resolve(workerDir, file), "utf8");
			expect(content).not.toContain("@duckdb/duckdb-wasm");
		}
	});

	test("src/react-app/components/ never imports from cartridges/", () => {
		const compDir = resolve(import.meta.dir, "../../components");
		const files = readdirSync(compDir).filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
		expect(files.length).toBeGreaterThan(0);
		for (const file of files) {
			const content = readFileSync(resolve(compDir, file), "utf8");
			expect(content).not.toContain("cartridges");
		}
	});
});

describe("Categorized Alert Reports & Episode Extraction", () => {
	test("collectFlagEpisodes handles rangeFilter and unsorted custom SQL rows", () => {
		const x = [200, 10, 110, 20, 100];
		const flags = [0, 1, 1, 1, 1];
		const vals = [15, 70, 95, 82, 90];

		const allEpisodes = collectFlagEpisodes(x, flags, vals, x.length, 15, 5, "max");
		expect(allEpisodes.length).toBe(2);
		expect(allEpisodes[0].pointCount).toBe(2);
		expect(allEpisodes[0].peakValue).toBe(95);
		expect(allEpisodes.reduce((acc, ep) => acc + ep.pointCount, 0)).toBe(4);

		const slicedEpisodes = collectFlagEpisodes(
			x,
			flags,
			vals,
			x.length,
			15,
			5,
			"max",
			{ startVal: 50, endVal: 150 },
		);
		expect(slicedEpisodes.length).toBe(1);
		expect(slicedEpisodes[0].pointCount).toBe(2);
		expect(slicedEpisodes[0].rawStartX).toBe(100);
		expect(slicedEpisodes[0].rawEndX).toBe(110);
	});

	test("categorizes and explains EV thermal alerts across physical modes", () => {
		const ev = getCartridgeById("ev");
		const report = analyzeCartridgeAlerts(
			ev,
			{
				columns: [
					"bucket_s",
					"cell_temp_c",
					"power_kw",
					"current_a",
					"elevation_m",
					"soc_pct",
					"is_thermal_alert",
				],
				columnData: {
					bucket_s: [100, 105, 500, 505, 900, 905, 1300],
					cell_temp_c: [43.2, 43.4, 43.8, 44.0, 42.6, 42.8, 46.2],
					power_kw: [62, 65, -45, -68, 12, 8, 55],
					current_a: [158, 165, -110, -170, 30, 20, 140],
					elevation_m: [320, 355, 680, 610, 400, 398, 520],
					soc_pct: [80, 79, 76, 77, 74, 74, 70],
					is_thermal_alert: [1, 1, 1, 1, 1, 1, 1],
				},
				rowCount: 7,
				executionTimeMs: 1,
				sql: "",
			},
			{ bucketSeconds: 5, tempAlertC: 42 },
		);

		expect(report.totalFlaggedPoints).toBe(7);
		expect(report.alerts.length).toBe(4);
		expect(report.categories.map((c) => c.id)).toEqual([
			"critical-overtemp",
			"regen-while-hot",
			"climb-discharge",
			"thermal-soak",
		]);
		for (const alert of report.alerts) {
			expect(alert.explanation.length).toBeGreaterThan(20);
			expect(alert.cause.length).toBeGreaterThan(20);
			expect(alert.recommendation.length).toBeGreaterThan(20);
		}
	});

	test("categorizes Aerospace G-load, EGT, compound, and landing alerts", () => {
		const aero = getCartridgeById("aerospace");
		const report = analyzeCartridgeAlerts(
			aero,
			{
				columns: [
					"time_s",
					"g_force",
					"egt_c",
					"flight_phase",
					"altitude_ft",
					"n1_pct",
					"is_anomaly",
				],
				columnData: {
					time_s: [80, 82, 1700, 1702, 1800, 1805, 2910],
					g_force: [1.1, 1.15, 0.38, 0.41, 1.75, 1.1, 1.68],
					egt_c: [825, 822, 745, 748, 760, 860, 740],
					flight_phase: [
						"Takeoff",
						"Takeoff",
						"Turbulence",
						"Turbulence",
						"Turbulence",
						"Turbulence",
						"Landing",
					],
					altitude_ft: [1200, 1400, 35000, 35000, 35000, 35000, 50],
					n1_pct: [96, 95, 77, 77, 78, 79, 55],
					is_anomaly: [1, 1, 1, 1, 1, 1, 1],
				},
				rowCount: 7,
				executionTimeMs: 1,
				sql: "",
			},
			{ gForceLimit: 1.55, egtLimit: 810 },
		);

		expect(report.totalFlaggedPoints).toBe(7);
		expect(report.categories.map((c) => c.id)).toEqual([
			"compound-excursion",
			"egt-overtemp",
			"landing-g-spike",
			"g-load-turbulence",
		]);
		const unloaded = report.alerts.find((a) => a.categoryId === "g-load-turbulence");
		expect(unloaded?.title).toContain("Unloaded Gust");
	});

	test("categorizes Motorsport braking zones and degrades gracefully on sparse custom SQL", () => {
		const ms = getCartridgeById("motorsport");
		const report = analyzeCartridgeAlerts(
			ms,
			{
				columns: [
					"distance_m",
					"brake",
					"speed_kph",
					"lat_g",
					"long_g",
					"speed_delta_kph",
					"is_braking_zone",
				],
				columnData: {
					distance_m: [1000, 1010, 2000, 2010, 3000, 4000],
					brake: [98, 95, 92, 90, 70, 75],
					speed_kph: [290, 180, 300, 220, 270, 285],
					lat_g: [1.3, 1.25, 0.25, 0.3, 0.4, 0.5],
					long_g: [-2.4, -2.2, -2.1, -1.9, -1.0, -1.2],
					speed_delta_kph: [4, 5, 3, 2, -3.5, 2.0],
					is_braking_zone: [1, 1, 1, 1, 1, 1],
				},
				rowCount: 6,
				executionTimeMs: 1,
				sql: "",
			},
			{ brakeThreshold: 65, smoothWindow: 5 },
		);

		expect(report.totalFlaggedPoints).toBe(6);
		expect(report.categories.map((c) => c.id)).toEqual([
			"heavy-trail-brake",
			"time-loss-brake",
			"straight-threshold",
			"corner-entry-modulation",
		]);

		// Custom SQL missing axis & metric columns should still summarize flagged points
		const sparseReport = analyzeCartridgeAlerts(
			ms,
			{
				columns: ["is_braking_zone"],
				columnData: { is_braking_zone: [0, 1, 1, 0, 1] },
				rowCount: 5,
				executionTimeMs: 1,
				sql: "SELECT is_braking_zone FROM ...",
			},
			{ brakeThreshold: 65, smoothWindow: 5 },
		);
		expect(sparseReport.totalFlaggedPoints).toBe(3);
		expect(sparseReport.alerts.length).toBe(1);
		expect(sparseReport.alerts[0].explanation).toContain("3 rows");
	});
});
