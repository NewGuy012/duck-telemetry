import type {
	ControlDef,
	DomainConfig,
	EngineeringInsight,
	InsightSeverity,
	QueryResult,
	SessionAnalysis,
	TelemetryKpi,
	XRangeFilter,
} from "../types/telemetry";
import { formatAxisRange } from "../utils/slice";
import {
	type AlertCategoryDef,
	assembleAlertReport,
	buildEpisodeAlert,
	collectFlagEpisodes,
	compactFacts,
	computeAxisRangeStats,
	computeEpisodeStats,
	countMatchingInEpisode,
	findExtremeWindow,
	findPeakIndex,
	getDominantStringValue,
	resolveParams,
} from "./analysisHelpers";

const ORBITAL_CONTROLS: ControlDef[] = [
	{
		id: "maxQLimitKpa",
		label: "Max-Q Limit",
		min: 22,
		max: 44,
		step: 1,
		defaultValue: 32,
		unit: "kPa",
	},
	{
		id: "axialGLimit",
		label: "Structural G",
		min: 2.6,
		max: 4.6,
		step: 0.1,
		defaultValue: 3.6,
		unit: "G",
		format: (v) => `${v.toFixed(1)} G`,
	},
	{
		id: "heatFluxLimit",
		label: "Heat Flux",
		min: 200,
		max: 460,
		step: 10,
		defaultValue: 320,
		unit: "kW/m²",
	},
	{
		id: "smoothSec",
		label: "RANGE Window",
		min: 0.5,
		max: 6.0,
		step: 0.5,
		defaultValue: 2.0,
		unit: "s",
		format: (v) => `±${(v / 2).toFixed(2)} s`,
	},
];

const ORBITAL_REGIME_COLORS: Record<string, string> = {
	Ascent: "#38bdf8",
	"Max-Q": "#f59e0b",
	"Stage Sep": "#a855f7",
	"Exo Coast": "#64748b",
	"Entry Burn": "#fb7185",
	"Aero Glide": "#f97316",
	"Landing Burn": "#34d399",
};

function analyzeOrbitalSession(
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	const kpis: TelemetryKpi[] = [];
	const insights: EngineeringInsight[] = [];
	const xArr = result.columnData.mission_time_s;
	if (!xArr || result.rowCount === 0) return { kpis, insights };

	const { maxQLimitKpa, axialGLimit, heatFluxLimit } = resolveParams(ORBITAL_CONTROLS, params);

	const altStats = computeAxisRangeStats(result.columnData.altitude_km, xArr, result.rowCount, rangeFilter);
	const velStats = computeAxisRangeStats(result.columnData.velocity_mps, xArr, result.rowCount, rangeFilter);
	if (altStats) {
		kpis.push({
			id: "orb-kpi-alt",
			label: rangeFilter ? "Slice Apogee" : "Booster Apogee",
			value: `${altStats.max.toFixed(1)} km`,
			detail: velStats ? `Peak ${Math.round(velStats.max).toLocaleString()} m/s` : undefined,
			tone: "neutral",
		});
	}

	const qStats = computeAxisRangeStats(result.columnData.dynamic_pressure_kpa, xArr, result.rowCount, rangeFilter);
	if (qStats) {
		kpis.push({
			id: "orb-kpi-q",
			label: "Max-Q Pressure",
			value: `${qStats.max.toFixed(1)} kPa`,
			detail: `Limit ${maxQLimitKpa} kPa`,
			tone: qStats.max >= maxQLimitKpa ? "warning" : "positive",
		});
	}

	const gStats = computeAxisRangeStats(result.columnData.axial_g, xArr, result.rowCount, rangeFilter);
	if (gStats) {
		kpis.push({
			id: "orb-kpi-g",
			label: "Peak Axial Load",
			value: `${gStats.max.toFixed(2)} G`,
			detail: `Limit ${axialGLimit.toFixed(1)} G`,
			tone: gStats.max >= axialGLimit ? "critical" : "positive",
		});
	}

	const propStats = computeAxisRangeStats(result.columnData.propellant_pct, xArr, result.rowCount, rangeFilter);
	if (propStats) {
		kpis.push({
			id: "orb-kpi-prop",
			label: "Propellant Margin",
			value: `${propStats.last.toFixed(1)}%`,
			detail: `Start ${propStats.first.toFixed(1)}%`,
			tone: propStats.last < 1.5 ? "warning" : "positive",
		});
	}

	const maxQ = findExtremeWindow(xArr, result.columnData.dynamic_pressure_kpa, result.rowCount, "max", 18, { minX: 25, maxX: 120 }, rangeFilter);
	if (maxQ) {
		const over = maxQ.peakValue >= maxQLimitKpa;
		insights.push({
			id: "orb-maxq",
			title: over ? "Ascent Max-Q Limit Exceedance" : "Ascent Max-Q Aerodynamic Peak",
			severity: over ? "warning" : "info",
			metricBadge: `${maxQ.peakValue.toFixed(1)} kPa`,
			...maxQ,
			issue: `Transonic aerodynamic load peaks at ${maxQ.peakValue.toFixed(1)} kPa (limit ${maxQLimitKpa} kPa) despite the Max-Q throttle bucket.`,
			solutions: "Deepen throttle bucket by 4–6% between T+56s and T+78s or delay gravity-turn pitchover by 1.5 s.",
		});
	}

	const meco = findExtremeWindow(xArr, result.columnData.velocity_mps, result.rowCount, "max", 18, { minX: 120, maxX: 175 }, rangeFilter);
	if (meco) {
		insights.push({
			id: "orb-meco",
			title: "MECO & Stage Separation",
			severity: "info",
			metricBadge: `${Math.round(meco.peakValue).toLocaleString()} m/s`,
			...meco,
			issue: "Booster reaches Main Engine Cutoff near 69 km altitude; Stage 2 MVac ignites and diverges along orbital ascent.",
			solutions: "Verify cold-gas RCS flip authority and confirm clean pneumatic pusher separation delta-v.",
		});
	}

	const entryG = findExtremeWindow(xArr, result.columnData.axial_g, result.rowCount, "max", 16, { minX: 375, maxX: 430 }, rangeFilter);
	if (entryG) {
		const over = entryG.peakValue >= axialGLimit;
		insights.push({
			id: "orb-entry-burn",
			title: over ? "Entry Burn Structural G-Spike" : "Supersonic Entry Burn Peak",
			severity: over ? "critical" : "warning",
			metricBadge: `${entryG.peakValue.toFixed(2)} G`,
			...entryG,
			issue: `3-engine retro-propulsion decelerates the booster through upper atmosphere at ${entryG.peakValue.toFixed(2)} G (limit ${axialGLimit.toFixed(1)} G).`,
			solutions: "Ignite entry burn 3–4 s earlier at higher altitude to spread retro delta-v and lower peak aerodynamic braking.",
		});
	}

	const heat = findExtremeWindow(xArr, result.columnData.heat_flux_kw_m2, result.rowCount, "max", 20, { minX: 385, maxX: 475 }, rangeFilter);
	if (heat) {
		const over = heat.peakValue >= heatFluxLimit;
		insights.push({
			id: "orb-thermal",
			title: over ? "Reentry Aero-Thermal Excursion" : "Peak Reentry Convective Heating",
			severity: over ? "critical" : "info",
			metricBadge: `${Math.round(heat.peakValue)} kW/m²`,
			...heat,
			issue: `Hypersonic grid-fin glide drives base-shield heat flux to ${Math.round(heat.peakValue)} kW/m² (limit ${heatFluxLimit} kW/m²).`,
			solutions: "Extend entry burn duration by 2 s to cut Mach number prior to dense stratospheric shear.",
		});
	}

	const landing = findExtremeWindow(xArr, result.columnData.axial_g, result.rowCount, "max", 16, { minX: 478, maxX: 510 }, rangeFilter);
	if (landing) {
		insights.push({
			id: "orb-landing",
			title: "ASDS Hover-Slam Landing Burn",
			severity: landing.peakValue >= axialGLimit ? "warning" : "info",
			metricBadge: `${landing.peakValue.toFixed(2)} G touchdown`,
			...landing,
			issue: "Single-engine terminal burn nulls descent rate onto the autonomous drone ship with ~1.8% residual propellant margin.",
			solutions: "Trim terminal throttle ramp to target 2.8–3.2 G peak deceleration while protecting leg-crush margin.",
		});
	}

	return { kpis, insights };
}

export const orbitalCartridge: DomainConfig = {
	id: "orbital",
	name: "Orbital Launch",
	codename: "LaunchControl",
	subtitle: "20,400-row booster ascent & ASDS recovery · RANGE window & Stage 2 ASOF JOIN",
	accentColor: "#38bdf8",
	featureBadge: "RANGE Window · ASOF JOIN · QUALIFY",
	xColumn: "mission_time_s",
	xLabel: "Mission Time",
	xUnit: "s",
	playbackTimeColumn: "mission_time_s",
	controls: ORBITAL_CONTROLS,
	regime: {
		column: "flight_phase",
		colors: ORBITAL_REGIME_COLORS,
	},
	hud: {
		clockPrefix: "T+",
		phaseColumn: "flight_phase",
		alertColumn: "is_envelope_alert",
		alertLabel: "ENVELOPE",
		gauges: [
			{ column: "altitude_km", label: "ALT", unit: "km", min: 0, max: 145, decimals: 1, color: "#38bdf8" },
			{ column: "velocity_mps", label: "VEL", unit: "m/s", min: 0, max: 2300, decimals: 0, color: "#f8fafc" },
			{ column: "dynamic_pressure_kpa", label: "MAX-Q", unit: "kPa", min: 0, max: 45, decimals: 1, color: "#f59e0b" },
			{ column: "propellant_pct", label: "PROP", unit: "%", min: 0, max: 100, decimals: 1, color: "#34d399" },
		],
	},
	spatial: {
		title: "Booster Ascent & ASDS Trajectory (km)",
		description: "Downrange (km) vs Altitude (km) across Ascent, Max-Q, MECO, Apogee, Entry Burn, Glide, and Landing Burn.",
		xColumn: "downrange_km",
		yColumn: "altitude_km",
		defaultColorColumn: "dynamic_pressure_kpa",
		closedLoop: false,
		flagColumn: "is_envelope_alert",
		flagLabel: "envelope alerts",
		flagColor: "#ef4444",
		colorOptions: [
			{ column: "dynamic_pressure_kpa", label: "Dynamic Pressure", unit: "kPa", scale: "sequential" },
			{ column: "velocity_mps", label: "Velocity", unit: "m/s", scale: "sequential" },
			{ column: "heat_flux_kw_m2", label: "Heat Flux", unit: "kW/m²", scale: "sequential" },
			{ column: "axial_g", label: "Axial G-Load", unit: "G", scale: "sequential" },
			{ column: "propellant_pct", label: "Propellant", unit: "%", scale: "sequential" },
			{ column: "mach", label: "Mach", unit: "M", scale: "sequential" },
		],
	},
	scatter: {
		title: "Flight Envelope (Velocity vs Altitude)",
		xColumn: "velocity_mps",
		xLabel: "Velocity",
		xUnit: "m/s",
		yColumn: "altitude_km",
		yLabel: "Altitude",
		yUnit: "km",
		colorColumn: "dynamic_pressure_kpa",
		colorScale: "sequential",
		xMin: 0,
		xMax: 2400,
		yMin: 0,
		yMax: 150,
		referenceShapes: [
			{ kind: "hline", y: 100, label: "Kármán 100 km", color: "#38bdf8" },
			{
				kind: "polyline",
				label: "35 kPa Q-Corridor",
				color: "#f59e0b",
				points: [
					[240, 0],
					[500, 11],
					[880, 19],
					[1450, 27],
					[2200, 34],
				],
			},
		],
	},
	traces: [
		{ column: "altitude_km", label: "Altitude", unit: "km", color: "#38bdf8", defaultVisible: true, areaFill: true, yMin: 0, yMax: 150 },
		{ column: "velocity_mps", label: "Velocity", unit: "m/s", color: "#e2e8f0", defaultVisible: true, yMin: 0, yMax: 2400 },
		{
			column: "dynamic_pressure_kpa",
			label: "Dynamic Pressure (Q)",
			unit: "kPa",
			color: "#f59e0b",
			defaultVisible: true,
			areaFill: true,
			yMin: 0,
			yMax: 46,
			flagColumn: "is_envelope_alert",
			flagColor: "#ef4444",
			threshold: { paramId: "maxQLimitKpa", color: "#f59e0b" },
		},
		{
			column: "axial_g",
			label: "Axial G-Load",
			unit: "G",
			color: "#fb7185",
			defaultVisible: true,
			yMin: 0,
			yMax: 4.8,
			flagColumn: "is_envelope_alert",
			flagColor: "#ef4444",
			threshold: { paramId: "axialGLimit", color: "#fb7185" },
		},
		{
			column: "heat_flux_kw_m2",
			label: "Aero Heat Flux",
			unit: "kW/m²",
			color: "#f97316",
			defaultVisible: false,
			areaFill: true,
			yMin: 0,
			yMax: 480,
			flagColumn: "is_envelope_alert",
			flagColor: "#ef4444",
			threshold: { paramId: "heatFluxLimit", color: "#f97316" },
		},
		{ column: "throttle_pct", label: "Engine Throttle", unit: "%", color: "#34d399", defaultVisible: false, areaFill: true, yMin: 0, yMax: 105 },
		{ column: "propellant_pct", label: "Propellant Remaining", unit: "%", color: "#22d3ee", defaultVisible: false, areaFill: true, yMin: 0, yMax: 100 },
		{ column: "mach", label: "Mach Number", unit: "M", color: "#a78bfa", defaultVisible: false, yMin: 0, yMax: 7.5 },
		{ column: "vertical_vel_mps", label: "Vertical Velocity", unit: "m/s", color: "#94a3b8", defaultVisible: false, zeroLine: true },
		{ column: "stage_sep_km", label: "Stage 2 Separation", unit: "km", color: "#c084fc", defaultVisible: false, areaFill: true },
	],
	sqlPresets: [
		{
			id: "orb-phase-summary",
			label: "Mission Phase Matrix (GROUP BY ALL)",
			badge: "GROUP BY ALL",
			sql: `SELECT
	flight_phase,
	COUNT(*) AS samples,
	ROUND(MIN(mission_time_s), 1) AS t_start_s,
	ROUND(MAX(mission_time_s), 1) AS t_end_s,
	ROUND(MAX(altitude_km), 1) AS peak_alt_km,
	ROUND(MAX(velocity_mps), 0) AS peak_vel_mps,
	ROUND(MAX(dynamic_pressure_kpa), 1) AS max_q_kpa,
	ROUND(MAX(axial_g), 2) AS peak_g,
	ROUND(MAX(heat_flux_kw_m2), 0) AS peak_heat_kw
FROM (
	SELECT
		mission_time_s, altitude_km, velocity_mps, dynamic_pressure_kpa, axial_g, heat_flux_kw_m2,
		CASE
			WHEN mission_time_s < 56.0 THEN 'Ascent'
			WHEN mission_time_s < 82.0 THEN 'Max-Q'
			WHEN mission_time_s < 152.0 THEN 'Ascent'
			WHEN mission_time_s < 164.0 THEN 'Stage Sep'
			WHEN mission_time_s < 388.0 THEN 'Exo Coast'
			WHEN mission_time_s < 414.0 THEN 'Entry Burn'
			WHEN mission_time_s < 482.0 THEN 'Aero Glide'
			ELSE 'Landing Burn'
		END AS flight_phase
	FROM booster_telemetry
)
GROUP BY ALL
ORDER BY t_start_s;`,
		},
		{
			id: "orb-peaks-qualify",
			label: "Peak Mission Milestones (arg_max)",
			badge: "ARG_MAX",
			sql: `SELECT 'Max-Q Peak' AS milestone,
	ROUND(arg_max(mission_time_s, dynamic_pressure_kpa), 2) AS t_plus_s,
	ROUND(MAX(dynamic_pressure_kpa), 2) AS value, 'kPa' AS unit
FROM booster_telemetry
UNION ALL
SELECT 'Booster Apogee',
	ROUND(arg_max(mission_time_s, altitude_km), 2),
	ROUND(MAX(altitude_km), 2), 'km'
FROM booster_telemetry
UNION ALL
SELECT 'Peak Axial Load',
	ROUND(arg_max(mission_time_s, axial_g), 2),
	ROUND(MAX(axial_g), 2), 'G'
FROM booster_telemetry
UNION ALL
SELECT 'Peak Reentry Heat Flux',
	ROUND(arg_max(mission_time_s, heat_flux_kw_m2), 2),
	ROUND(MAX(heat_flux_kw_m2), 1), 'kW/m²'
FROM booster_telemetry;`,
		},
		{
			id: "orb-stage2-asof",
			label: "Stage 2 Divergence (ASOF JOIN)",
			badge: "ASOF JOIN",
			sql: `SELECT
	FLOOR(b.mission_time_s / 30.0) * 30.0 AS t_bucket_s,
	ROUND(AVG(b.altitude_km), 1) AS booster_alt_km,
	ROUND(AVG(s2.s2_altitude_km), 1) AS stage2_alt_km,
	ROUND(AVG(s2.s2_velocity_mps), 0) AS stage2_vel_mps,
	ROUND(AVG(SQRT(POWER(s2.s2_downrange_km - b.downrange_km, 2) + POWER(s2.s2_altitude_km - b.altitude_km, 2))), 1) AS sep_km
FROM booster_telemetry b
ASOF JOIN stage2_orbit s2
	ON b.mission_time_s >= s2.mission_time_s
WHERE b.mission_time_s >= 152.0
GROUP BY ALL
ORDER BY t_bucket_s;`,
		},
		{
			id: "orb-summarize",
			label: "Full Telemetry Profile (SUMMARIZE)",
			badge: "SUMMARIZE",
			sql: `SUMMARIZE SELECT altitude_km, downrange_km, velocity_mps, dynamic_pressure_kpa, axial_g, heat_flux_kw_m2, propellant_pct FROM booster_telemetry;`,
		},
	],
	initSql: `
CREATE OR REPLACE TABLE booster_telemetry AS
WITH seq AS (
	SELECT i, ROUND(i * 0.025, 3)::DOUBLE AS t
	FROM generate_series(0, 20399) AS s(i)
),
kinematics AS (
	SELECT
		t AS mission_time_s,
		CASE
			WHEN t < 152.0 THEN 66.0 * POWER(t / 152.0, 2.35)
			WHEN t < 388.0 THEN 66.0 + 432.0 * ((t - 152.0) / 236.0)
			WHEN t < 414.0 THEN 498.0 + 47.6 * ((t - 388.0) / 26.0) - 9.0 * POWER((t - 388.0) / 26.0, 2)
			WHEN t < 482.0 THEN 536.6 + 77.5 * ((t - 414.0) / 68.0) - 34.5 * POWER((t - 414.0) / 68.0, 2)
			ELSE 579.6 + 3.5 * ((t - 482.0) / 28.0) - 1.75 * POWER((t - 482.0) / 28.0, 2)
		END AS downrange_km,
		CASE
			WHEN t < 152.0 THEN 69.0 * POWER(t / 152.0, 2.15)
			WHEN t < 388.0 THEN 142.0 - 0.00506944 * POWER(t - 272.0, 2)
			WHEN t < 482.0 THEN 4.2 + 69.6 * POWER(1.0 - (t - 388.0) / 94.0, 1.38)
			ELSE 4.2 * POWER(1.0 - (t - 482.0) / 28.0, 2.0)
		END AS altitude_km,
		CASE
			WHEN t < 56.0 THEN 100.0
			WHEN t < 82.0 THEN 100.0 - 28.0 * EXP(-POWER((t - 68.0) / 8.5, 2))
			WHEN t < 152.0 THEN 100.0
			WHEN t < 388.0 THEN 0.0
			WHEN t < 414.0 THEN 33.0 * SIN(PI() * (t - 388.0) / 26.0)
			WHEN t < 482.0 THEN 0.0
			ELSE 72.0 * POWER(SIN(PI() * (t - 482.0) / 28.0), 0.75)
		END AS throttle_pct,
		CASE
			WHEN t < 152.0 THEN 100.0 - 83.5 * (t / 152.0)
			WHEN t < 388.0 THEN 16.5
			WHEN t < 414.0 THEN 16.5 - 9.0 * ((t - 388.0) / 26.0)
			WHEN t < 482.0 THEN 7.5
			ELSE GREATEST(1.8, 7.5 - 5.7 * ((t - 482.0) / 28.0))
		END AS propellant_pct
	FROM seq
),
vel AS (
	SELECT
		*,
		COALESCE((LEAD(downrange_km, 4) OVER (ORDER BY mission_time_s) - LAG(downrange_km, 4) OVER (ORDER BY mission_time_s)) * 1000.0 / 0.2, 0.0) AS vx_mps,
		COALESCE((LEAD(altitude_km, 4) OVER (ORDER BY mission_time_s) - LAG(altitude_km, 4) OVER (ORDER BY mission_time_s)) * 1000.0 / 0.2, 0.0) AS vz_mps
	FROM kinematics
),
aero AS (
	SELECT
		mission_time_s,
		ROUND(downrange_km, 3) AS downrange_km,
		ROUND(GREATEST(0.0, altitude_km), 3) AS altitude_km,
		ROUND(SQRT(vx_mps * vx_mps + vz_mps * vz_mps), 2) AS velocity_mps,
		ROUND(vz_mps, 2) AS vertical_vel_mps,
		ROUND(throttle_pct, 1) AS throttle_pct,
		ROUND(propellant_pct, 2) AS propellant_pct,
		1.225 * EXP(-GREATEST(0.0, altitude_km) / 7.4) AS rho
	FROM vel
)
SELECT
	mission_time_s,
	downrange_km,
	altitude_km,
	velocity_mps,
	vertical_vel_mps,
	ROUND(velocity_mps / GREATEST(295.0, 340.3 - LEAST(11.0, altitude_km) * 4.1), 2) AS mach,
	ROUND(0.5 * rho * velocity_mps * velocity_mps / 1000.0, 2) AS dynamic_pressure_kpa,
	ROUND(
		CASE
			WHEN mission_time_s < 152.0 THEN (1.28 + 2.48 * POWER(mission_time_s / 152.0, 1.55)) * (0.42 + 0.58 * throttle_pct / 100.0)
			WHEN mission_time_s < 388.0 THEN 0.04 + 0.02 * ABS(SIN(mission_time_s * 0.12))
			WHEN mission_time_s < 414.0 THEN 0.45 + 3.45 * SIN(PI() * (mission_time_s - 388.0) / 26.0)
			WHEN mission_time_s < 482.0 THEN 0.4 + 2.55 * EXP(-POWER((mission_time_s - 455.0) / 18.0, 2))
			ELSE 1.0 + 2.25 * SIN(PI() * (mission_time_s - 482.0) / 28.0)
		END,
		2
	) AS axial_g,
	ROUND(
		LEAST(460.0, 1520.0 * SQRT(rho) * POWER(velocity_mps / 1000.0, 3) * CASE WHEN mission_time_s > 360.0 THEN 1.35 ELSE 0.55 END),
		1
	) AS heat_flux_kw_m2,
	throttle_pct,
	propellant_pct
FROM aero;

CREATE OR REPLACE TABLE stage2_orbit AS
SELECT
	ROUND(152.0 + i * 0.1, 3)::DOUBLE AS mission_time_s,
	ROUND(66.0 + 2.1 * (i * 0.1) + 0.0068 * POWER(i * 0.1, 2), 2) AS s2_downrange_km,
	ROUND(69.0 + 142.0 * (1.0 - EXP(-(i * 0.1) / 190.0)), 2) AS s2_altitude_km,
	ROUND(2150.0 + 5300.0 * ((i * 0.1) / 358.0), 1) AS s2_velocity_mps
FROM generate_series(0, 3580) AS s(i)
WHERE i % 5 != 0;
`.trim(),
	buildQuery: (params) => {
		const { maxQLimitKpa, axialGLimit, heatFluxLimit, smoothSec } = resolveParams(ORBITAL_CONTROLS, params);
		const halfSec = Number((smoothSec / 2).toFixed(2));

		return `WITH phased AS (
	SELECT
		b.mission_time_s,
		b.downrange_km,
		b.altitude_km,
		AVG(b.velocity_mps) OVER w AS velocity_mps,
		b.vertical_vel_mps,
		b.mach,
		AVG(b.dynamic_pressure_kpa) OVER w AS dynamic_pressure_kpa,
		AVG(b.axial_g) OVER w AS axial_g,
		AVG(b.heat_flux_kw_m2) OVER w AS heat_flux_kw_m2,
		b.throttle_pct,
		b.propellant_pct,
		CASE
			WHEN s2.s2_altitude_km IS NULL THEN 0.0
			ELSE SQRT(POWER(s2.s2_downrange_km - b.downrange_km, 2) + POWER(s2.s2_altitude_km - b.altitude_km, 2))
		END AS stage_sep_km,
		CASE
			WHEN b.mission_time_s < 56.0 THEN 'Ascent'
			WHEN b.mission_time_s < 82.0 THEN 'Max-Q'
			WHEN b.mission_time_s < 152.0 THEN 'Ascent'
			WHEN b.mission_time_s < 164.0 THEN 'Stage Sep'
			WHEN b.mission_time_s < 388.0 THEN 'Exo Coast'
			WHEN b.mission_time_s < 414.0 THEN 'Entry Burn'
			WHEN b.mission_time_s < 482.0 THEN 'Aero Glide'
			ELSE 'Landing Burn'
		END AS flight_phase
	FROM booster_telemetry b
	LEFT ASOF JOIN stage2_orbit s2
		ON b.mission_time_s >= s2.mission_time_s
	WINDOW w AS (
		ORDER BY b.mission_time_s
		RANGE BETWEEN ${halfSec} PRECEDING AND ${halfSec} FOLLOWING
	)
)
SELECT
	mission_time_s,
	downrange_km,
	altitude_km,
	ROUND(velocity_mps, 1) AS velocity_mps,
	vertical_vel_mps,
	mach,
	ROUND(dynamic_pressure_kpa, 2) AS dynamic_pressure_kpa,
	ROUND(axial_g, 2) AS axial_g,
	ROUND(heat_flux_kw_m2, 1) AS heat_flux_kw_m2,
	throttle_pct,
	propellant_pct,
	ROUND(stage_sep_km, 2) AS stage_sep_km,
	flight_phase,
	CASE
		WHEN dynamic_pressure_kpa >= ${maxQLimitKpa}
			OR axial_g >= ${axialGLimit.toFixed(1)}
			OR heat_flux_kw_m2 >= ${heatFluxLimit}
		THEN 1 ELSE 0
	END AS is_envelope_alert
FROM phased
ORDER BY mission_time_s;`;
	},
	analyzeSession: analyzeOrbitalSession,
	analyzeAlerts: (result, params, rangeFilter) => {
		const { maxQLimitKpa, axialGLimit, heatFluxLimit } = resolveParams(ORBITAL_CONTROLS, params);
		const xArr = result.columnData.mission_time_s;
		const qArr = result.columnData.dynamic_pressure_kpa;
		const gArr = result.columnData.axial_g;
		const heatArr = result.columnData.heat_flux_kw_m2;
		const phaseArr = result.columnData.flight_phase;

		const defs: Record<string, AlertCategoryDef> = {
			"compound-reentry": {
				label: "Compound Aero-Thermal Load",
				description: `Simultaneous exceedance of two or more limits (Q ≥ ${maxQLimitKpa} kPa, G ≥ ${axialGLimit.toFixed(1)} G, Heat ≥ ${heatFluxLimit} kW/m²).`,
				severity: "critical",
			},
			"heat-flux": {
				label: "Reentry Thermal Exceedance",
				description: `Convective heating exceeds ${heatFluxLimit} kW/m² during supersonic atmospheric entry.`,
				severity: "critical",
			},
			"axial-g": {
				label: "Structural Axial G-Load",
				description: `Vehicle axial acceleration exceeds ${axialGLimit.toFixed(1)} G during MECO, entry burn, or hover-slam.`,
				severity: "warning",
			},
			"max-q": {
				label: "Max-Q Aerodynamic Limit",
				description: `Dynamic pressure exceeds ${maxQLimitKpa} kPa across transonic ascent or lower-atmosphere glide.`,
				severity: "warning",
			},
			"envelope-flag": {
				label: "Flight Envelope Alert",
				description: "Samples flagged with is_envelope_alert = 1.",
				severity: "warning",
			},
		};
		const order = ["compound-reentry", "heat-flux", "axial-g", "max-q", "envelope-flag"];
		const episodes = collectFlagEpisodes(xArr, result.columnData.is_envelope_alert, qArr ?? gArr ?? heatArr, result.rowCount, 4, 14, "max", rangeFilter);

		const alerts = episodes.map((ep, idx) => {
			const qS = computeEpisodeStats(qArr, ep.indices);
			const gS = computeEpisodeStats(gArr, ep.indices);
			const hS = computeEpisodeStats(heatArr, ep.indices);
			const altS = computeEpisodeStats(result.columnData.altitude_km, ep.indices);
			const phase = getDominantStringValue(phaseArr, ep.indices) ?? "Flight";
			const qHit = qArr ? countMatchingInEpisode(ep.indices, (i) => Number(qArr[i]) >= maxQLimitKpa) : 0;
			const gHit = gArr ? countMatchingInEpisode(ep.indices, (i) => Number(gArr[i]) >= axialGLimit) : 0;
			const hHit = heatArr ? countMatchingInEpisode(ep.indices, (i) => Number(heatArr[i]) >= heatFluxLimit) : 0;
			const hits = (qHit > 0 ? 1 : 0) + (gHit > 0 ? 1 : 0) + (hHit > 0 ? 1 : 0);
			const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, "s");

			let categoryId = "envelope-flag";
			let severity: InsightSeverity = "warning";
			let title = `${phase} Envelope Alert #${idx + 1}`;
			let metricBadge = `${ep.pointCount} pts`;
			let cause = "Booster telemetry exited configured aero-thermal or structural margins.";
			let recommendation = "Inspect throttle profile and entry-burn timing relative to atmospheric density.";

			if (hits >= 2) {
				categoryId = "compound-reentry";
				severity = "critical";
				title = `${phase} Compound Envelope Excursion`;
				metricBadge = [gHit && gS ? `${gS.max.toFixed(2)} G` : "", hHit && hS ? `${Math.round(hS.max)} kW/m²` : "", qHit && qS ? `${qS.max.toFixed(1)} kPa` : ""].filter(Boolean).join(" · ");
				cause = `Overlapping aerodynamic, structural, and thermal loads peaked simultaneously during ${phase}.`;
				recommendation = "Shift entry burn ignition earlier and widen the ascent Max-Q throttle bucket.";
			} else if (hHit > 0 && hS) {
				categoryId = "heat-flux";
				severity = hS.max >= heatFluxLimit + 40 ? "critical" : "warning";
				title = `${phase} Reentry Thermal Peak`;
				metricBadge = `${Math.round(hS.max)} kW/m²`;
				cause = `Hypersonic stagnation heating exceeded ${heatFluxLimit} kW/m² through upper stratospheric air.`;
				recommendation = "Extend 3-engine entry burn by 2 s to lower entry velocity before grid-fin glide.";
			} else if (gHit > 0 && gS) {
				categoryId = "axial-g";
				severity = gS.max >= axialGLimit + 0.3 ? "critical" : "warning";
				title = `${phase} Structural G-Load Peak`;
				metricBadge = `${gS.max.toFixed(2)} G`;
				cause = `High thrust-to-weight near tank depletion or retro-deceleration drove axial load past ${axialGLimit.toFixed(1)} G.`;
				recommendation = "Throttle down outer Merlin engines slightly ahead of MECO or taper retro thrust ramp.";
			} else if (qHit > 0 && qS) {
				categoryId = "max-q";
				severity = qS.max >= maxQLimitKpa + 4 ? "critical" : "warning";
				title = `${phase} Dynamic Pressure Exceedance`;
				metricBadge = `${qS.max.toFixed(1)} kPa`;
				cause = `Peak dynamic pressure reached ${qS.max.toFixed(1)} kPa (+${(qS.max - maxQLimitKpa).toFixed(1)} kPa over limit).`;
				recommendation = "Deepen Max-Q throttle bucket by 5% to reduce fairing and interstage bending moment.";
			}

			const peakIndex = findPeakIndex(
				ep.indices,
				(i) =>
					(qArr ? Number(qArr[i]) / maxQLimitKpa : 0) +
					(gArr ? Number(gArr[i]) / axialGLimit : 0) +
					(heatArr ? Number(heatArr[i]) / heatFluxLimit : 0),
				ep.peakIndex,
			);

			return buildEpisodeAlert(ep, defs, {
				id: `orb-alert-${idx}`,
				categoryId,
				title,
				severity,
				peakIndex,
				metricBadge,
				thresholdLabel: `Q ≥ ${maxQLimitKpa} kPa | G ≥ ${axialGLimit.toFixed(1)} G | Heat ≥ ${heatFluxLimit} kW/m²`,
				telemetryFacts: compactFacts([
					["Phase", phase],
					["Window", rangeText],
					["Alt", altS ? `${altS.min.toFixed(1)}–${altS.max.toFixed(1)} km` : null],
					["Max-Q", qS ? `${qS.max.toFixed(1)} kPa` : null],
					["Peak G", gS ? `${gS.max.toFixed(2)} G` : null],
					["Heat", hS ? `${Math.round(hS.max)} kW/m²` : null],
				]),
				explanation: `${ep.pointCount.toLocaleString()} samples across ${rangeText} (${phase}) exceeded flight envelope limits.`,
				cause,
				recommendation,
			});
		});

		return assembleAlertReport(
			"Launch Envelope Alerts",
			`Flagged when Q ≥ ${maxQLimitKpa} kPa, axial G ≥ ${axialGLimit.toFixed(1)} G, or heat flux ≥ ${heatFluxLimit} kW/m²`,
			defs,
			order,
			alerts,
		);
	},
};
