/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CARTRIDGES, getCartridgeById } from "../index";
import {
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
		expect(clamped).toEqual({ bucketSeconds: 1, tempAlertC: 42 });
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

describe("Cloudflare Worker Isolation Guardrail", () => {
	test("src/worker/ never imports @duckdb/duckdb-wasm", () => {
		const workerDir = resolve(import.meta.dir, "../../../worker");
		const files = readdirSync(workerDir).filter((f) => f.endsWith(".ts"));
		expect(files.length).toBeGreaterThan(0);
		for (const file of files) {
			const content = readFileSync(resolve(workerDir, file), "utf8");
			expect(content).not.toContain("@duckdb/duckdb-wasm");
		}
	});
});
