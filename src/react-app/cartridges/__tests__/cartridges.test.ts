/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as duckdb from "@duckdb/duckdb-wasm";
import { assertTrustedBundleUrl } from "../../db/duckdb";
import type { QueryResult, TelemetryColumn } from "../../types/telemetry";
import {
	buildLegendGradient,
	COLORMAP_OPTIONS,
	computeScaleBounds,
	interpolateScale,
	normalizeValue,
} from "../../utils/colorScales";
import {
	countFlaggedRows,
	formatAxisRange,
	getAxisBounds,
	isSliceActive,
	rangeToSliceWindow,
	sliceWindowToRange,
} from "../../utils/slice";
import {
	assertReadOnlyStatement,
	getStatementKind,
	isReadOnlyStatement,
	MAX_SQL_LENGTH,
	prepareExplainSql,
	prepareSummarizeSql,
	tokenizeSql,
} from "../../utils/sqlHighlight";
import {
	analyzeCartridgeAlerts,
	analyzeCartridgeSession,
	collectFlagEpisodes,
	findExtremeWindow,
	getDefaultParams,
	resolveParams,
} from "../analysisHelpers";
import { CARTRIDGES, getCartridgeById } from "../index";

function makeResult(columnData: Record<string, TelemetryColumn>): QueryResult {
	const columns = Object.keys(columnData);
	const rowCount = columns.length > 0 ? columnData[columns[0]].length : 0;
	return { columns, columnData, rowCount, executionTimeMs: 1, sql: "" };
}

describe("Cartridges & SQL Generation", () => {
	test("registers all four cartridges with valid schemas, controls, HUD/scatter/presets, and clamped SQL", () => {
		expect(CARTRIDGES.map((c) => c.id)).toEqual(["orbital", "motorsport", "aerospace", "ev"]);

		for (const cartridge of CARTRIDGES) {
			expect(cartridge.initSql.length).toBeGreaterThan(100);
			expect(cartridge.traces.length).toBeGreaterThanOrEqual(8);
			expect(cartridge.regime?.column).toBeTruthy();
			expect(cartridge.scatter?.xColumn).toBeTruthy();
			expect(cartridge.hud?.gauges.length).toBeGreaterThanOrEqual(3);
			expect(cartridge.sqlPresets?.length).toBeGreaterThanOrEqual(3);
			expect(
				cartridge.spatial.colorOptions.some(
					(o) => o.column === cartridge.spatial.defaultColorColumn,
				),
			).toBe(true);

			const sql = cartridge.buildQuery(getDefaultParams(cartridge.controls));
			for (const trace of cartridge.traces) expect(sql).toContain(trace.column);
			for (const opt of cartridge.spatial.colorOptions) expect(sql).toContain(opt.column);
			expect(sql).toContain(cartridge.regime!.column);
			for (const preset of cartridge.sqlPresets!) {
				expect(isReadOnlyStatement(preset.sql)).toBe(true);
			}
			for (const ctrl of cartridge.controls) {
				expect(ctrl.min).toBeLessThan(ctrl.max);
				expect(ctrl.step).toBeGreaterThan(0);
				expect(ctrl.defaultValue).toBeGreaterThanOrEqual(ctrl.min);
				expect(ctrl.defaultValue).toBeLessThanOrEqual(ctrl.max);
			}
		}

		const orb = getCartridgeById("orbital");
		const orbSql = orb.buildQuery({ maxQLimitKpa: 35, axialGLimit: 4.1, heatFluxLimit: 360, smoothSec: 4 });
		expect(orbSql).toContain("RANGE BETWEEN 2 PRECEDING AND 2 FOLLOWING");
		expect(orbSql).toContain("LEFT ASOF JOIN stage2_orbit");
		expect(orbSql).toContain("dynamic_pressure_kpa >= 35");

		const ms = getCartridgeById("motorsport");
		expect(ms.buildQuery({ smoothWindow: 9, latGThreshold: 2.1, speedLossCutoff: 4.5 })).toContain(
			"ROWS BETWEEN 4 PRECEDING AND 4 FOLLOWING",
		);
		expect(ms.buildQuery({ brakeThreshold: Number.NaN, smoothWindow: 999 })).toContain(
			"ROWS BETWEEN 12 PRECEDING AND 12 FOLLOWING",
		);

		const aero = getCartridgeById("aerospace");
		const aeroSql = aero.buildQuery({ gForceLimit: 1.75, turbulenceStdLimit: 0.14, aoaLimit: 6.25 });
		expect(aeroSql).toContain("0.75");
		expect(aeroSql).toContain("g_volatility > 0.14");
		expect(aeroSql).toContain("aoa_deg > 6.25");

		const ev = getCartridgeById("ev");
		const evSql = ev.buildQuery({ bucketSeconds: 10, packCapacityKwh: 90, powerLimitKw: 75 });
		expect(evSql).toContain("FLOOR(time_s / 10.0) * 10.0");
		expect(evSql).toContain("/ 90.0");
		expect(evSql).toContain("ABS(power_kw) >= 75");
		expect(
			resolveParams(ev.controls, { bucketSeconds: -5, tempAlertC: Number.POSITIVE_INFINITY }),
		).toEqual({ bucketSeconds: 1, tempAlertC: 42, packCapacityKwh: 75, powerLimitKw: 65 });
	});
});

describe("Security Guards, SQL Parser & CSP", () => {
	test("preserves SQL round-trip and blocks read-only/multi-statement bypasses", () => {
		const sample = `-- comment\nSELECT AVG(speed_kph), 'Cruise' AS phase FROM lap_a WHERE brake >= 65;`;
		const tokens = tokenizeSql(sample);
		expect(tokens.map((t) => t.text).join("")).toBe(sample);
		expect(tokens.some((t) => t.type === "comment")).toBe(true);
		expect(tokens.some((t) => t.type === "keyword" && t.text === "SELECT")).toBe(true);
		expect(tokens.some((t) => t.type === "function" && t.text === "AVG")).toBe(true);

		expect(assertReadOnlyStatement("SELECT 1; -- trailing comment")).toBe("SELECT 1");
		expect(prepareExplainSql("-- leading\nSELECT 1;")).toBe("EXPLAIN -- leading\nSELECT 1");
		expect(prepareExplainSql("EXPLAIN SELECT 1;")).toBe("EXPLAIN SELECT 1");
		expect(isReadOnlyStatement("WITH x AS (SELECT 1) SELECT * FROM x;")).toBe(true);
		expect(isReadOnlyStatement("-- test\nEXPLAIN SELECT 1")).toBe(true);
		expect(isReadOnlyStatement("SELECT $$hello; world$$ AS s")).toBe(true);
		expect(isReadOnlyStatement("PIVOT lap_a ON gear USING AVG(speed_kph)")).toBe(true);
		expect(getStatementKind("SUMMARIZE SELECT 1")).toBe("SUMMARIZE");
		expect(prepareSummarizeSql("SELECT 1;")).toBe("SUMMARIZE (SELECT 1)");
		expect(() => prepareSummarizeSql("EXPLAIN SELECT 1")).toThrow();
		expect(() => prepareSummarizeSql("SUMMARIZE SELECT 1")).toThrow();
		expect(isReadOnlyStatement(`SELECT '${"a".repeat(MAX_SQL_LENGTH)}'`)).toBe(false);

		// Mutating, multi-statement, and parser-confusion bypass attempts must be rejected
		const blocked = [
			"DROP TABLE lap_a",
			"SELECT 1; DELETE FROM lap_a",
			"COPY lap_a TO 'out.parquet'",
			"EXPLAIN EXPLAIN DROP TABLE lap_a",
			"EXPLAIN ANALYZE SELECT 1",
			"EXPLAIN (ANALYZE) DELETE FROM lap_a",
			"SELECT $$'$$; DROP TABLE lap_a -- '",
			"SELECT /* /* */ '; DROP TABLE lap_a -- */ '",
			"SELECT 'unterminated",
			"SELECT /* unterminated",
			"SELECT $tag$unterminated",
		];
		for (const q of blocked) {
			expect(isReadOnlyStatement(q)).toBe(false);
			expect(() => prepareExplainSql(q)).toThrow();
		}
	});

	test("validates DuckDB CDN URLs and keeps public/_headers CSP synced with PACKAGE_VERSION", () => {
		const expectedPrefix = `https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@${duckdb.PACKAGE_VERSION}/dist/`;
		expect(assertTrustedBundleUrl(`${expectedPrefix}duckdb-base.wasm`, "module")).toBe(
			`${expectedPrefix}duckdb-base.wasm`,
		);

		const badUrls = [
			null,
			"",
			"https://evil.example/duckdb-base.wasm",
			"https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@0.0.1/dist/duckdb-base.wasm",
			`${expectedPrefix}../../other/pkg.js`,
			`${expectedPrefix}%2e%2e/pkg.js`,
			`${expectedPrefix}duckdb-base.wasm?x=1`,
			`${expectedPrefix}duckdb-base.wasm#frag`,
		];
		for (const u of badUrls) {
			expect(() => assertTrustedBundleUrl(u, "module")).toThrow();
		}

		const headers = readFileSync(resolve(import.meta.dir, "../../../../public/_headers"), "utf8");
		expect(headers).toContain(`script-src 'self' 'wasm-unsafe-eval' ${expectedPrefix};`);
		expect(headers).toContain(`connect-src 'self' ${expectedPrefix};`);
		expect(headers).toContain("img-src 'self';");
		expect(headers).toContain("Cross-Origin-Opener-Policy: same-origin");
		expect(headers).toContain("Cross-Origin-Resource-Policy: same-origin");
	});

	test("enforces Worker and Cartridge isolation boundaries", () => {
		const workerDir = resolve(import.meta.dir, "../../../worker");
		const workerFiles = readdirSync(workerDir).filter((f) => f.endsWith(".ts"));
		expect(workerFiles.length).toBeGreaterThan(0);
		for (const file of workerFiles) {
			expect(readFileSync(resolve(workerDir, file), "utf8")).not.toContain("@duckdb/duckdb-wasm");
		}

		const compDir = resolve(import.meta.dir, "../../components");
		const compFiles = readdirSync(compDir).filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
		expect(compFiles.length).toBeGreaterThan(0);
		for (const file of compFiles) {
			expect(readFileSync(resolve(compDir, file), "utf8")).not.toContain("cartridges");
		}
	});
});

describe("Color Scales, Slice Math & Episode Analysis", () => {
	test("computes color scales, slice ranges, and episode extraction", () => {
		expect(computeScaleBounds([10, 50, Number.NaN, 20], "sequential")).toEqual({ min: 10, max: 50 });
		expect(computeScaleBounds([-0.25, 0.8], "diverging")).toEqual({ min: -0.8, max: 0.8 });
		expect(normalizeValue(0, -0.8, 0.8)).toBeCloseTo(0.5, 6);
		for (const opt of COLORMAP_OPTIONS) {
			expect(interpolateScale(0.25, "sequential", opt.id)).toMatch(/^rgb\(\d+,\d+,\d+\)$/);
			expect(interpolateScale(0.5, "diverging", opt.id)).toBe("rgb(148,163,184)");
			expect(buildLegendGradient("sequential", opt.id)).toContain("linear-gradient");
		}

		expect(getAxisBounds([10, 30, 50], 3)).toEqual({ xMin: 10, xMax: 50 });
		const slice = rangeToSliceWindow(20, 40, 10, 50);
		expect(slice).toEqual({ startPct: 25, endPct: 75 });
		expect(isSliceActive(slice)).toBe(true);
		expect(sliceWindowToRange(slice, 10, 50)).toEqual({ startVal: 20, endVal: 40 });
		expect(formatAxisRange(Number.NaN, 10, "s")).toBe("—");
		expect(countFlaggedRows([1, 0, 1, 1], [10, 20, 30, 40], 4, { startVal: 15, endVal: 35 })).toBe(1);

		// Unsorted custom SQL rows + rangeFilter
		const x = [200, 10, 110, 20, 100];
		const flags = [0, 1, 1, 1, 1];
		const vals = [15, 70, 95, 82, 90];
		const all = collectFlagEpisodes(x, flags, vals, x.length, 15, 5, "max");
		expect(all.length).toBe(2);
		expect(all[0].peakValue).toBe(95);
		const sliced = collectFlagEpisodes(x, flags, vals, x.length, 15, 5, "max", {
			startVal: 50,
			endVal: 150,
		});
		expect(sliced.length).toBe(1);
		expect(sliced[0].rawStartX).toBe(100);
		expect(findExtremeWindow(x, vals, x.length, "min", 15)?.peakIndex).toBe(0);
	});

	test("produces slice-aware KPIs, insights, and categorized alerts across all domains", () => {
		const orb = getCartridgeById("orbital");
		const orbSession = analyzeCartridgeSession(
			orb,
			makeResult({
				mission_time_s: [0, 68, 152, 272, 400, 440, 500],
				altitude_km: [0, 12.2, 69.0, 142.0, 60.0, 26.0, 1.2],
				velocity_mps: [0, 565, 2150, 1830, 1650, 1280, 180],
				dynamic_pressure_kpa: [0, 38.2, 0.2, 0, 6.0, 31.0, 8.0],
				axial_g: [1.28, 2.2, 3.72, 0.04, 3.9, 2.1, 3.1],
				heat_flux_kw_m2: [0, 80, 15, 0, 280, 405, 10],
				propellant_pct: [100, 62, 16.5, 16.5, 11.0, 7.5, 2.1],
				flight_phase: ["Ascent", "Max-Q", "Stage Sep", "Exo Coast", "Entry Burn", "Aero Glide", "Landing Burn"],
				is_envelope_alert: [0, 1, 1, 0, 1, 1, 0],
			}),
			getDefaultParams(orb.controls),
		);
		expect(orbSession.kpis.length).toBe(4);
		expect(orbSession.insights.some((i) => i.id === "orb-maxq")).toBe(true);
		const orbAlerts = analyzeCartridgeAlerts(
			orb,
			makeResult({
				mission_time_s: [68, 69, 150, 400, 440, 441],
				altitude_km: [12, 13, 68, 58, 28, 27],
				dynamic_pressure_kpa: [38, 37, 0.2, 35, 12, 11],
				axial_g: [2.1, 2.2, 3.8, 3.9, 2.0, 1.9],
				heat_flux_kw_m2: [80, 82, 10, 360, 410, 395],
				flight_phase: ["Max-Q", "Max-Q", "Ascent", "Entry Burn", "Aero Glide", "Aero Glide"],
				is_envelope_alert: [1, 1, 1, 1, 1, 1],
			}),
			getDefaultParams(orb.controls),
		);
		expect(orbAlerts.categories.map((c) => c.id)).toEqual([
			"compound-reentry",
			"heat-flux",
			"axial-g",
			"max-q",
		]);

		const ms = getCartridgeById("motorsport");
		const msDist = Array.from({ length: 50 }, (_, i) => i * 20);
		const msSession = analyzeCartridgeSession(
			ms,
			makeResult({
				distance_m: msDist,
				speed_kph: msDist.map(() => 210),
				throttle: msDist.map((_, i) => (i >= 5 && i <= 40 ? 10 : 85)),
				brake: msDist.map((_, i) => (i >= 5 && i <= 40 ? 5 : 0)),
				delta_t: msDist.map((_, i) => (i < 25 ? 0.01 * i : 0.25 - 0.03 * (i - 25))),
				speed_delta_kph: msDist.map((_, i) => (i === 30 ? -4.2 : 1.5)),
				lat_g: msDist.map((_, i) => (i === 20 ? 2.1 : 0.4)),
				long_g: msDist.map(() => -0.2),
				gear: msDist.map(() => 5),
				rpm: msDist.map(() => 11200),
				is_braking_zone: msDist.map(() => 0),
			}),
			getDefaultParams(ms.controls),
			{ startVal: 100, endVal: 950 },
		);
		expect(msSession.kpis.length).toBe(4);
		expect(msSession.insights.some((i) => i.id === "ms-coast-gap")).toBe(true);
		expect(msSession.insights.some((i) => i.id === "ms-delta-swing")).toBe(true);

		const msAlerts = analyzeCartridgeAlerts(
			ms,
			makeResult({
				distance_m: [1000, 1010, 2000, 2010, 3000, 4000],
				brake: [98, 95, 92, 90, 70, 75],
				speed_kph: [290, 180, 300, 220, 270, 285],
				lat_g: [1.3, 1.25, 0.25, 0.3, 0.4, 0.5],
				long_g: [-2.4, -2.2, -2.1, -1.9, -1.0, -1.2],
				speed_delta_kph: [4, 5, 3, 2, -3.5, 2.0],
				is_braking_zone: [1, 1, 1, 1, 1, 1],
			}),
			{ brakeThreshold: 65, smoothWindow: 5 },
		);
		expect(msAlerts.categories.map((c) => c.id)).toEqual([
			"heavy-trail-brake",
			"time-loss-brake",
			"straight-threshold",
			"corner-entry-modulation",
		]);

		// Sparse custom SQL missing axis & metric columns falls back gracefully
		const sparse = analyzeCartridgeAlerts(
			ms,
			makeResult({ is_braking_zone: [0, 1, 1, 0, 1] }),
			{ brakeThreshold: 65, smoothWindow: 5 },
		);
		expect(sparse.totalFlaggedPoints).toBe(3);
		expect(sparse.alerts[0].explanation).toContain("3 rows");

		const aero = getCartridgeById("aerospace");
		const aeroSession = analyzeCartridgeSession(
			aero,
			makeResult({
				time_s: [0, 360, 720],
				altitude_ft: [1000, 18000, 35000],
				mach: [0.3, 0.65, 0.82],
				g_force: [1.0, 1.2, 1.05],
				egt_c: [720, 790, 750],
				aoa_deg: [2.0, 7.1, 3.0],
				n1_pct: [92, 89, 77],
				fuel_flow_pph: [7200, 7200, 3600],
				flight_phase: ["Takeoff", "Climb", "Cruise"],
				is_anomaly: [0, 1, 0],
			}),
			getDefaultParams(aero.controls),
		);
		expect(aeroSession.kpis.length).toBe(4);
		expect(aeroSession.insights.some((i) => i.id === "aero-aoa-peak")).toBe(true);

		const aeroAlerts = analyzeCartridgeAlerts(
			aero,
			makeResult({
				time_s: [80, 82, 200, 1700, 1702, 1800, 1805, 2910],
				g_force: [1.1, 1.15, 1.1, 0.38, 0.41, 1.75, 1.1, 1.68],
				egt_c: [825, 822, 760, 745, 748, 760, 860, 740],
				aoa_deg: [3.0, 3.0, 7.3, 3.0, 3.0, 3.0, 3.0, 4.0],
				flight_phase: ["Takeoff", "Takeoff", "Climb", "Turbulence", "Turbulence", "Turbulence", "Turbulence", "Landing"],
				altitude_ft: [1200, 1400, 12000, 35000, 35000, 35000, 35000, 50],
				n1_pct: [96, 95, 90, 77, 77, 78, 79, 55],
				is_anomaly: [1, 1, 1, 1, 1, 1, 1, 1],
			}),
			{ gForceLimit: 1.55, egtLimit: 810, aoaLimit: 6.75 },
		);
		expect(aeroAlerts.categories.map((c) => c.id)).toEqual([
			"compound-excursion",
			"egt-overtemp",
			"landing-g-spike",
			"g-load-turbulence",
			"aoa-high-alpha",
		]);

		const ev = getCartridgeById("ev");
		const evSession = analyzeCartridgeSession(
			ev,
			makeResult({
				bucket_s: [0, 60, 120, 180],
				cell_temp_c: [32, 34, 37, 38],
				power_kw: [40, 70, -50, 20],
				voltage_v: [400, 392, 408, 401],
				net_energy_kwh: [0.5, 1.7, 0.9, 1.2],
				soc_pct: [91.5, 90.0, 91.0, 90.5],
				regen_kwh: [0, 0, 0.8, 0.8],
				efficiency_wh_km: [220, 480, -310, 190],
				is_thermal_alert: [0, 0, 0, 0],
			}),
			{ bucketSeconds: 60, tempAlertC: 42, packCapacityKwh: 80, powerLimitKw: 65 },
		);
		expect(evSession.kpis.length).toBe(4);
		expect(evSession.insights.some((i) => i.id === "ev-thermal-ramp")).toBe(true);

		const evAlerts = analyzeCartridgeAlerts(
			ev,
			makeResult({
				bucket_s: [100, 105, 500, 505, 900, 905, 1300],
				cell_temp_c: [43.2, 43.4, 43.8, 44.0, 42.6, 42.8, 46.2],
				power_kw: [62, 65, -45, -68, 12, 8, 55],
				current_a: [158, 165, -110, -170, 30, 20, 140],
				elevation_m: [320, 355, 680, 610, 400, 398, 520],
				soc_pct: [80, 79, 76, 77, 74, 74, 70],
				is_thermal_alert: [1, 1, 1, 1, 1, 1, 1],
			}),
			{ bucketSeconds: 5, tempAlertC: 42 },
		);
		expect(evAlerts.categories.map((c) => c.id)).toEqual([
			"critical-overtemp",
			"regen-while-hot",
			"climb-discharge",
			"thermal-soak",
		]);
	});
});
