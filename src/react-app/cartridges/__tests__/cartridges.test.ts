/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CARTRIDGES, getCartridgeById } from "../index";
import { findExtremeWindow, findFlagClusters } from "../analysisHelpers";
import {
	buildLegendGradient,
	COLORMAP_OPTIONS,
	computeScaleBounds,
	interpolateScale,
	normalizeValue,
} from "../../utils/colorScales";
import { tokenizeSql } from "../../utils/sqlHighlight";

function getDefaultParams(
	controls: (typeof CARTRIDGES)[number]["controls"],
): Record<string, number> {
	const out: Record<string, number> = {};
	for (const c of controls) {
		out[c.id] = c.defaultValue;
	}
	return out;
}

describe("TelemetrySQL Cartridges", () => {
	test("registers all three domain cartridges with unique IDs", () => {
		const ids = CARTRIDGES.map((c) => c.id);
		expect(ids).toEqual(["motorsport", "aerospace", "ev"]);
		expect(new Set(ids).size).toBe(3);
	});

	test("every cartridge has valid controls, traces, and spatial definitions", () => {
		for (const cartridge of CARTRIDGES) {
			expect(cartridge.initSql.length).toBeGreaterThan(100);
			expect(cartridge.traces.length).toBeGreaterThanOrEqual(8);
			expect(cartridge.spatial.colorOptions.length).toBeGreaterThanOrEqual(2);

			const defaultSignals = cartridge.traces.filter(
				(t) => t.defaultVisible !== false,
			);
			const extraSignals = cartridge.traces.filter(
				(t) => t.defaultVisible === false,
			);
			expect(defaultSignals.length).toBeGreaterThanOrEqual(3);
			expect(extraSignals.length).toBeGreaterThanOrEqual(3);

			const sql = cartridge.buildQuery(getDefaultParams(cartridge.controls));
			for (const trace of cartridge.traces) {
				expect(sql).toContain(trace.column);
			}
			for (const opt of cartridge.spatial.colorOptions) {
				expect(sql).toContain(opt.column);
			}

			const colorCols = new Set(
				cartridge.spatial.colorOptions.map((o) => o.column),
			);
			expect(colorCols.has(cartridge.spatial.defaultColorColumn)).toBe(true);

			for (const ctrl of cartridge.controls) {
				expect(ctrl.min).toBeLessThan(ctrl.max);
				expect(ctrl.step).toBeGreaterThan(0);
				expect(ctrl.defaultValue).toBeGreaterThanOrEqual(ctrl.min);
				expect(ctrl.defaultValue).toBeLessThanOrEqual(ctrl.max);
			}
		}
	});

	test("Motorsport SQL uses ASOF JOIN and LAG windowing and responds to sliders", () => {
		const ms = getCartridgeById("motorsport");
		const sqlDefault = ms.buildQuery(getDefaultParams(ms.controls));
		expect(sqlDefault).toContain("ASOF JOIN");
		expect(sqlDefault).toContain("LAG(");
		expect(sqlDefault).toContain("65");

		const sqlCustom = ms.buildQuery({ brakeThreshold: 80, smoothWindow: 9 });
		expect(sqlCustom).toContain("80");
		expect(sqlCustom).toContain("ROWS BETWEEN 4 PRECEDING AND 4 FOLLOWING");
	});

	test("Aerospace SQL generates 30k-row flight log and uses AVG() OVER + CASE", () => {
		const aero = getCartridgeById("aerospace");
		expect(aero.initSql).toContain("generate_series(0, 29999)");

		const sql = aero.buildQuery({ gForceLimit: 1.75, egtLimit: 840 });
		expect(sql).toContain("AVG(");
		expect(sql).toContain("OVER (");
		expect(sql).toContain("CASE");
		expect(sql).toContain("0.75");
		expect(sql).toContain("840");
	});

	test("EV Battery SQL generates 50k-row drive log and uses time bucketing + SUM() OVER", () => {
		const ev = getCartridgeById("ev");
		expect(ev.initSql).toContain("generate_series(0, 49999)");

		const sql = ev.buildQuery({ bucketSeconds: 10, tempAlertC: 44 });
		expect(sql).toContain("FLOOR(time_s / 10.0) * 10.0");
		expect(sql).toContain("GROUP BY bucket_s");
		expect(sql).toContain("SUM(");
		expect(sql).toContain("OVER (ORDER BY bucket_s)");
		expect(sql).toContain("44");
	});
});

describe("SQL Highlighter", () => {
	test("preserves exact SQL text round-trip and classifies tokens", () => {
		const sample = `-- test query\nSELECT AVG(speed_kph), 'Cruise' AS phase FROM lap_a WHERE brake >= 65;`;
		const tokens = tokenizeSql(sample);
		expect(tokens.map((t) => t.text).join("")).toBe(sample);
		expect(tokens.some((t) => t.type === "comment")).toBe(true);
		expect(tokens.some((t) => t.type === "keyword" && t.text === "SELECT")).toBe(
			true,
		);
		expect(tokens.some((t) => t.type === "function" && t.text === "AVG")).toBe(
			true,
		);
		expect(tokens.some((t) => t.type === "string" && t.text === "'Cruise'")).toBe(
			true,
		);
		expect(tokens.some((t) => t.type === "number" && t.text === "65")).toBe(
			true,
		);
	});
});

describe("Color Scales", () => {
	test("computes sequential and zero-symmetric diverging bounds", () => {
		expect(computeScaleBounds([10, 50, Number.NaN, 20], "sequential")).toEqual({
			min: 10,
			max: 50,
		});
		expect(computeScaleBounds([-0.25, 0.8], "diverging")).toEqual({
			min: -0.8,
			max: 0.8,
		});
		expect(normalizeValue(0, -0.8, 0.8)).toBeCloseTo(0.5, 6);
		expect(interpolateScale(0.5, "diverging")).toBe("rgb(148,163,184)");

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
	});
});

describe("Engineer's Analysis Helpers & Cartridge Insights", () => {
	test("groups flagged clusters and identifies extreme windows", () => {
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
		expect(minWin?.startX).toBe(0);
		expect(minWin?.endX).toBe(15);
	});

	test("every cartridge generates actionable insights with valid slice ranges", () => {
		for (const cartridge of CARTRIDGES) {
			expect(typeof cartridge.analyzeResults).toBe("function");
			const xCol = cartridge.xColumn;
			const cols: Record<string, number[]> = {
				[xCol]: [0, 500, 1000, 1800, 2900],
			};
			for (const trace of cartridge.traces) {
				cols[trace.column] = [10, 85, -20, 95, 50];
				if (trace.flagColumn) {
					cols[trace.flagColumn] = [0, 0, 0, 1, 0];
				}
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
				expect(item.issue.length).toBeGreaterThan(10);
				expect(item.solutions.length).toBeGreaterThan(10);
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
