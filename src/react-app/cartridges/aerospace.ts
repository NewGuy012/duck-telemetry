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
	countAxisMatches,
	countMatchingInEpisode,
	findExtremeWindow,
	findPeakIndex,
	formatMetricSuffix,
	getDominantStringInRange,
	getDominantStringValue,
	integrateTrapezoid,
	resolveParams,
} from "./analysisHelpers";

const AEROSPACE_CONTROLS: ControlDef[] = [
	{ id: "gForceLimit", label: "G-Load Limit", min: 1.2, max: 2.5, step: 0.05, defaultValue: 1.55, unit: "G", format: (v) => `±${v.toFixed(2)} G` },
	{ id: "egtLimit", label: "EGT Limit", min: 720, max: 900, step: 10, defaultValue: 810, unit: "°C" },
	{ id: "turbulenceStdLimit", label: "Turbulence σ", min: 0.04, max: 0.25, step: 0.01, defaultValue: 0.1, unit: "G", format: (v) => `σ > ${v.toFixed(2)} G` },
	{ id: "aoaLimit", label: "AoA Limit", min: 4.5, max: 7.5, step: 0.25, defaultValue: 6.75, unit: "deg", format: (v) => `${v.toFixed(2)}°` },
];

const FLIGHT_PHASE_COLORS: Record<string, string> = {
	Takeoff: "#34d399",
	Climb: "#38bdf8",
	Cruise: "#64748b",
	Turbulence: "#f43f5e",
	Descent: "#a855f7",
	Landing: "#f59e0b",
};

function analyzeAerospaceSession(
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	const kpis: TelemetryKpi[] = [];
	const insights: EngineeringInsight[] = [];
	const xArr = result.columnData.time_s;
	if (!xArr || result.rowCount === 0) return { kpis, insights };

	const { gForceLimit: gLimit, egtLimit, turbulenceStdLimit, aoaLimit } = resolveParams(AEROSPACE_CONTROLS, params);

	const phaseArr = result.columnData.flight_phase;
	if (phaseArr) {
		const { matched, total } = countAxisMatches(xArr, result.rowCount, (i) => String(phaseArr[i]) === "Turbulence", rangeFilter);
		const topPhase = getDominantStringInRange(phaseArr, xArr, result.rowCount, rangeFilter) ?? "Cruise";
		const turbPct = total > 0 ? (matched / total) * 100 : 0;
		kpis.push({
			id: "aero-kpi-phase",
			label: "Dominant Phase",
			value: topPhase,
			detail: `Turb ${turbPct.toFixed(1)}% (σ > ${turbulenceStdLimit.toFixed(2)} G)`,
			tone: turbPct > 15 ? "warning" : "neutral",
		});
	}

	const altStats = computeAxisRangeStats(result.columnData.altitude_ft, xArr, result.rowCount, rangeFilter);
	const machStats = computeAxisRangeStats(result.columnData.mach, xArr, result.rowCount, rangeFilter);
	if (altStats) {
		kpis.push({
			id: "aero-kpi-alt",
			label: "Peak Altitude",
			value: `${Math.round(altStats.max).toLocaleString()} ft`,
			detail: machStats ? `Max M${machStats.max.toFixed(2)}` : undefined,
			tone: "neutral",
		});
	}

	const gStats = computeAxisRangeStats(result.columnData.g_force, xArr, result.rowCount, rangeFilter);
	if (gStats) {
		const breached = gStats.max > gLimit || gStats.min < 2.0 - gLimit;
		kpis.push({
			id: "aero-kpi-g",
			label: "G-Load Envelope",
			value: `${gStats.min.toFixed(2)}–${gStats.max.toFixed(2)} G`,
			detail: `Limit ±${gLimit.toFixed(2)} G`,
			tone: breached ? "critical" : "positive",
		});
	}

	const fuelBurnLb = integrateTrapezoid(xArr, result.columnData.fuel_flow_pph, result.rowCount, 1 / 3600, rangeFilter);
	if (fuelBurnLb !== null) {
		kpis.push({
			id: "aero-kpi-fuel",
			label: "Est. Fuel Burn",
			value: `${Math.round(fuelBurnLb).toLocaleString()} lb`,
			detail: `${Math.round(fuelBurnLb * 0.453592).toLocaleString()} kg`,
			tone: "neutral",
		});
	}

	const cruiseAnomaly = collectFlagEpisodes(xArr, result.columnData.is_anomaly, result.columnData.g_force, result.rowCount, 80, 60, "max", rangeFilter)
		.find((c) => c.startX >= 400 && c.endX <= 2600);
	const turbPeak = cruiseAnomaly ?? findExtremeWindow(xArr, result.columnData.g_force, result.rowCount, "max", 120, { minX: 400, maxX: 2600 }, rangeFilter);
	if (turbPeak) {
		insights.push({
			id: "aero-turbulence",
			title: "Cruise Clear-Air Turbulence",
			severity: turbPeak.peakValue > gLimit ? "critical" : "warning",
			metricBadge: `${turbPeak.peakValue.toFixed(2)} G peak`,
			startX: turbPeak.startX,
			endX: turbPeak.endX,
			peakIndex: turbPeak.peakIndex,
			issue: `Vertical load oscillation exceeds ±${gLimit.toFixed(2)} G in cruise, elevating airframe fatigue.`,
			solutions: "Slow to Va / M0.76 turbulence speed, request ±2,000 ft flight level change, and stabilize thrust.",
		});
	}

	const egtPeak = findExtremeWindow(xArr, result.columnData.egt_c, result.rowCount, "max", 90, undefined, rangeFilter);
	if (egtPeak) {
		const over = egtPeak.peakValue > egtLimit;
		insights.push({
			id: "aero-egt-peak",
			title: "Exhaust Gas Over-Temp Excursion",
			severity: over ? "critical" : "info",
			metricBadge: `${egtPeak.peakValue.toFixed(0)} °C (limit ${egtLimit} °C)`,
			...egtPeak,
			issue: over
				? `EGT rises ${(egtPeak.peakValue - egtLimit).toFixed(0)} °C above ${egtLimit} °C, accelerating turbine blade creep.`
				: `Peak EGT stays within ${egtLimit} °C under sustained high thrust.`,
			solutions: "Reduce thrust to climb/cruise derate, shed non-essential bleed loads, and schedule hot-section borescope.",
		});
	}

	const aoaPeak = findExtremeWindow(xArr, result.columnData.aoa_deg, result.rowCount, "max", 70, undefined, rangeFilter);
	if (aoaPeak) {
		const over = aoaPeak.peakValue > aoaLimit;
		const phaseSuffix = phaseArr?.[aoaPeak.peakIndex] ? ` · ${String(phaseArr[aoaPeak.peakIndex])}` : "";
		insights.push({
			id: "aero-aoa-peak",
			title: over ? "High-Alpha AoA Exceedance" : "Peak Angle of Attack",
			severity: over ? "warning" : "info",
			metricBadge: `${aoaPeak.peakValue.toFixed(2)}° (limit ${aoaLimit.toFixed(2)}°)${phaseSuffix}`,
			...aoaPeak,
			issue: over
				? `Angle of attack reaches ${aoaPeak.peakValue.toFixed(2)}° (> ${aoaLimit.toFixed(2)}°), eroding stall margin.`
				: `Peak AoA stays within ${aoaLimit.toFixed(2)}° at ${aoaPeak.peakValue.toFixed(2)}°.`,
			solutions: "Trim pitch smoothly and maintain airspeed above Vls + 15 kts in gusts.",
		});
	}

	const takeoffEgt = findExtremeWindow(xArr, result.columnData.egt_c, result.rowCount, "max", 75, { minX: 0, maxX: 300 }, rangeFilter);
	if (takeoffEgt) {
		insights.push({
			id: "aero-takeoff-thermal",
			title: "Takeoff Thrust Thermal Peak",
			severity: takeoffEgt.peakValue > egtLimit ? "warning" : "info",
			metricBadge: `${takeoffEgt.peakValue.toFixed(0)} °C${formatMetricSuffix(result.columnData.n1_pct, takeoffEgt.peakIndex, (v) => `${v.toFixed(0)}% N1`)}`,
			...takeoffEgt,
			issue: "High takeoff N1 in dense low-altitude air drives elevated EGT and peak fuel burn.",
			solutions: "Use assumed-temperature flex takeoff derate and engage climb thrust promptly at acceleration altitude.",
		});
	}

	const landingG = findExtremeWindow(xArr, result.columnData.g_force, result.rowCount, "max", 60, { minX: 2650, maxX: 3000 }, rangeFilter);
	if (landingG) {
		insights.push({
			id: "aero-touchdown",
			title: "Landing Flare & Touchdown Spike",
			severity: landingG.peakValue > gLimit ? "warning" : "info",
			metricBadge: `${landingG.peakValue.toFixed(2)} G touchdown`,
			...landingG,
			issue: "Firm touchdown sink rate and reverse-thrust spool-up concentrate landing-gear shock loads.",
			solutions: "Initiate flare slightly earlier near 30 ft RA and hold nose attitude smoothly through touchdown.",
		});
	}

	return { kpis, insights };
}

export const aerospaceCartridge: DomainConfig = {
	id: "aerospace",
	name: "Aerospace",
	codename: "FlightDeck",
	subtitle: "30,000-row flight log · Rolling phase & anomaly classification",
	accentColor: "#818cf8",
	featureBadge: "Window AVG() OVER · CASE",
	xColumn: "time_s",
	xLabel: "Flight Time",
	xUnit: "s",
	playbackTimeColumn: "time_s",
	controls: AEROSPACE_CONTROLS,
	regime: { column: "flight_phase", colors: FLIGHT_PHASE_COLORS },
	hud: {
		phaseColumn: "flight_phase",
		alertColumn: "is_anomaly",
		alertLabel: "ANOMALY",
		gauges: [
			{ column: "altitude_ft", label: "ALT", unit: "ft", min: 0, max: 38000, decimals: 0, color: "#818cf8" },
			{ column: "airspeed_kts", label: "IAS", unit: "kts", min: 0, max: 520, decimals: 0, color: "#22d3ee" },
			{ column: "g_force", label: "LOAD", unit: "G", min: 0.2, max: 2.0, decimals: 2, color: "#f59e0b" },
			{ column: "egt_c", label: "EGT", unit: "°C", min: 500, max: 900, decimals: 0, color: "#fb7185" },
		],
	},
	spatial: {
		title: "Flight Path Trajectory (km)",
		description: "2D ground track across all 6 flight phases. Red markers indicate G-load, AoA, or EGT anomalies.",
		xColumn: "x",
		yColumn: "y",
		defaultColorColumn: "altitude_ft",
		closedLoop: false,
		flagColumn: "is_anomaly",
		flagLabel: "anomalies",
		flagColor: "#f43f5e",
		colorOptions: [
			{ column: "altitude_ft", label: "Altitude", unit: "ft", scale: "sequential" },
			{ column: "g_force", label: "Vertical G-Load", unit: "G", scale: "sequential" },
			{ column: "egt_c", label: "EGT Temp", unit: "°C", scale: "sequential" },
			{ column: "vertical_speed_fpm", label: "Vertical Speed", unit: "ft/min", scale: "diverging" },
			{ column: "mach", label: "Mach Number", unit: "M", scale: "sequential" },
		],
	},
	scatter: {
		title: "V–n Flight Envelope (Airspeed vs G-Load)",
		xColumn: "airspeed_kts",
		xLabel: "Airspeed",
		xUnit: "kts",
		yColumn: "g_force",
		yLabel: "Vertical G",
		yUnit: "G",
		colorColumn: "altitude_ft",
		colorScale: "sequential",
		xMin: 0,
		xMax: 520,
		yMin: 0.2,
		yMax: 2.2,
		referenceShapes: [
			{ kind: "hline", y: 1.0, label: "1.0 G", color: "#475569" },
			{ kind: "hline", y: 1.55, paramId: "gForceLimit", symmetricAround: 1.0, label: "G-Limit", color: "#f59e0b" },
		],
	},
	traces: [
		{ column: "altitude_ft", label: "Altitude", unit: "ft", color: "#818cf8", defaultVisible: true, areaFill: true, yMin: 0, yMax: 38000 },
		{ column: "airspeed_kts", label: "Airspeed", unit: "kts", color: "#22d3ee", defaultVisible: true, yMin: 0, yMax: 520 },
		{
			column: "g_force",
			label: "G-Force",
			unit: "G",
			color: "#f59e0b",
			defaultVisible: true,
			yMin: 0.2,
			yMax: 2.0,
			flagColumn: "is_anomaly",
			flagColor: "#f43f5e",
			threshold: { paramId: "gForceLimit", mode: "symmetricAround", center: 1.0, color: "#f59e0b" },
		},
		{
			column: "egt_c",
			label: "Exhaust Gas Temp",
			unit: "°C",
			color: "#fb7185",
			defaultVisible: true,
			yMin: 500,
			yMax: 900,
			flagColumn: "is_anomaly",
			flagColor: "#f43f5e",
			threshold: { paramId: "egtLimit", color: "#fb7185" },
		},
		{ column: "vertical_speed_fpm", label: "Vertical Speed", unit: "ft/min", color: "#38bdf8", defaultVisible: false, zeroLine: true },
		{ column: "mach", label: "Mach Number", unit: "M", color: "#a78bfa", defaultVisible: false, yMin: 0, yMax: 0.95 },
		{ column: "n1_pct", label: "Engine N1 Thrust", unit: "%", color: "#34d399", defaultVisible: false, areaFill: true, yMin: 0, yMax: 105 },
		{ column: "fuel_flow_pph", label: "Fuel Flow", unit: "lb/hr", color: "#facc15", defaultVisible: false, areaFill: true },
		{
			column: "aoa_deg",
			label: "Angle of Attack",
			unit: "deg",
			color: "#f472b6",
			defaultVisible: false,
			yMin: 0,
			yMax: 14,
			flagColumn: "is_anomaly",
			flagColor: "#f43f5e",
			threshold: { paramId: "aoaLimit", color: "#f472b6" },
		},
	],
	sqlPresets: [
		{
			id: "aero-phases",
			label: "Flight Phase Breakdown (GROUP BY ALL)",
			badge: "PHASES",
			sql: `WITH w AS (
	SELECT *, STDDEV(g_force) OVER (ORDER BY time_s ROWS BETWEEN 60 PRECEDING AND 60 FOLLOWING) AS gv,
		COALESCE(LEAD(altitude_ft, 20) OVER (ORDER BY time_s) - LAG(altitude_ft, 20) OVER (ORDER BY time_s), 0.0) AS d_alt
	FROM flight_log
)
SELECT
	CASE WHEN time_s < 180 THEN 'Takeoff' WHEN time_s > 2780 THEN 'Landing' WHEN gv > 0.10 THEN 'Turbulence' WHEN d_alt > 45 THEN 'Climb' WHEN d_alt < -45 THEN 'Descent' ELSE 'Cruise' END AS phase,
	COUNT(*) AS samples,
	ROUND(AVG(altitude_ft), 0) AS avg_alt_ft,
	ROUND(MAX(g_force), 2) AS max_g,
	ROUND(MAX(egt_c), 1) AS peak_egt_c
FROM w
GROUP BY ALL
ORDER BY samples DESC;`,
		},
		{
			id: "aero-egt-corr",
			label: "Propulsion Correlation (corr & regr_slope)",
			badge: "REGR",
			sql: `SELECT
	ROUND(corr(n1_pct, egt_c), 4) AS corr_n1_egt,
	ROUND(regr_slope(egt_c, n1_pct), 2) AS deg_c_per_n1_pct,
	ROUND(arg_max(time_s, egt_c), 1) AS peak_egt_time_s,
	ROUND(MAX(egt_c), 1) AS peak_egt_c
FROM flight_log;`,
		},
		{
			id: "aero-summarize",
			label: "Full Flight Log Profile (SUMMARIZE)",
			badge: "SUMMARIZE",
			sql: `SUMMARIZE SELECT altitude_ft, airspeed_kts, g_force, egt_c, n1_pct FROM flight_log;`,
		},
	],
	initSql: `
CREATE OR REPLACE TABLE flight_log AS
WITH seq AS (SELECT i, (i * 0.1)::DOUBLE AS time_s FROM generate_series(0, 29999) AS s(i))
SELECT
	time_s,
	ROUND(time_s * 0.145 + 18.0 * SIN(time_s * 0.0028), 3) AS x,
	ROUND(32.0 * SIN(time_s * 0.0021) + 12.0 * COS(time_s * 0.0045) - 12.0, 3) AS y,
	ROUND(GREATEST(0.0, CASE
		WHEN time_s < 60.0 THEN 0.0
		WHEN time_s < 180.0 THEN ((time_s - 60.0) / 120.0) * 3200.0
		WHEN time_s < 750.0 THEN 3200.0 + ((time_s - 180.0) / 570.0) * 31800.0
		WHEN time_s < 2050.0 THEN 35000.0 + 90.0 * SIN(time_s * 0.015)
		WHEN time_s < 2780.0 THEN 35000.0 - ((time_s - 2050.0) / 730.0) * 33800.0
		WHEN time_s < 2910.0 THEN 1200.0 - ((time_s - 2780.0) / 130.0) * 1200.0
		ELSE 0.0
	END), 1) AS altitude_ft,
	ROUND(GREATEST(0.0, CASE
		WHEN time_s < 60.0 THEN (time_s / 60.0) * 155.0
		WHEN time_s < 180.0 THEN 155.0 + ((time_s - 60.0) / 120.0) * 95.0
		WHEN time_s < 750.0 THEN 250.0 + ((time_s - 180.0) / 570.0) * 215.0
		WHEN time_s < 2050.0 THEN 465.0 + 6.0 * SIN(time_s * 0.02)
		WHEN time_s < 2780.0 THEN 465.0 - ((time_s - 2050.0) / 730.0) * 305.0
		WHEN time_s < 2910.0 THEN 160.0 - ((time_s - 2780.0) / 130.0) * 32.0
		ELSE GREATEST(0.0, 128.0 - (time_s - 2910.0) * 1.6)
	END), 1) AS airspeed_kts,
	ROUND(1.0 + CASE
		WHEN time_s BETWEEN 52.0 AND 75.0 THEN 0.34 * SIN((time_s - 52.0) * 0.14)
		WHEN time_s BETWEEN 1650.0 AND 2040.0 THEN
			0.62 * SIN(time_s * 0.42) * COS(time_s * 0.11)
			+ 0.36 * EXP(-POWER((time_s - 1795.0) / 18.0, 2))
			+ 0.32 * EXP(-POWER((time_s - 1925.0) / 14.0, 2))
		WHEN time_s BETWEEN 2902.0 AND 2922.0 THEN 0.66 * EXP(-POWER((time_s - 2910.0) / 4.5, 2))
		ELSE 0.03 * SIN(time_s * 0.18)
	END, 3) AS g_force,
	ROUND(CASE
		WHEN time_s < 180.0 THEN 690.0 + 135.0 * EXP(-POWER((time_s - 85.0) / 55.0, 2))
		WHEN time_s < 750.0 THEN 782.0 + 8.0 * SIN(time_s * 0.03)
		WHEN time_s < 1650.0 THEN 742.0 + 5.0 * SIN(time_s * 0.02)
		WHEN time_s < 2050.0 THEN 755.0 + 98.0 * EXP(-POWER((time_s - 1835.0) / 38.0, 2)) + 16.0 * SIN(time_s * 0.09)
		WHEN time_s < 2780.0 THEN 635.0 + 8.0 * COS(time_s * 0.02)
		WHEN time_s < 2945.0 THEN 680.0 + 115.0 * EXP(-POWER((time_s - 2920.0) / 16.0, 2))
		ELSE 520.0
	END, 1) AS egt_c,
	ROUND(CASE
		WHEN time_s < 180.0 THEN 94.0 + 3.0 * SIN(time_s * 0.05)
		WHEN time_s < 750.0 THEN 89.0 + 1.5 * SIN(time_s * 0.03)
		WHEN time_s < 2050.0 THEN 76.5 + 2.5 * SIN(time_s * 0.04)
		WHEN time_s < 2780.0 THEN 34.0 + 2.0 * COS(time_s * 0.03)
		WHEN time_s < 2910.0 THEN 61.0 + 6.0 * SIN(time_s * 0.06)
		ELSE GREATEST(21.0, 58.0 - (time_s - 2910.0) * 0.8)
	END, 1) AS n1_pct
FROM seq;
`.trim(),
	buildQuery: (params) => {
		const { gForceLimit: gLimit, egtLimit, turbulenceStdLimit, aoaLimit } = resolveParams(AEROSPACE_CONTROLS, params);

		return `WITH windowed AS (
	SELECT
		time_s, x, y, altitude_ft, airspeed_kts, g_force, egt_c, n1_pct,
		AVG(altitude_ft) OVER (ORDER BY time_s ROWS BETWEEN 40 PRECEDING AND 40 FOLLOWING) AS smooth_alt_ft,
		COALESCE(LEAD(altitude_ft, 20) OVER (ORDER BY time_s) - LAG(altitude_ft, 20) OVER (ORDER BY time_s), 0.0) AS delta_alt,
		STDDEV(g_force) OVER (ORDER BY time_s ROWS BETWEEN 60 PRECEDING AND 60 FOLLOWING) AS g_volatility
	FROM flight_log
)
SELECT
	time_s, x, y,
	ROUND(smooth_alt_ft, 1) AS altitude_ft,
	airspeed_kts, g_force, egt_c,
	ROUND(delta_alt * 15.0, 0) AS vertical_speed_fpm,
	ROUND((airspeed_kts * (1.0 + smooth_alt_ft * 0.000014)) / 661.5, 3) AS mach,
	n1_pct,
	ROUND((n1_pct * 122.0) * EXP(-smooth_alt_ft / 42000.0), 0) AS fuel_flow_pph,
	ROUND(GREATEST(0.0, CASE
		WHEN time_s < 55.0 THEN 0.5
		WHEN time_s < 750.0 THEN 6.2 + (g_force - 1.0) * 4.5
		WHEN time_s < 2050.0 THEN 2.4 + (g_force - 1.0) * 4.2
		WHEN time_s < 2915.0 THEN 4.8 + (g_force - 1.0) * 4.0
		ELSE 0.8
	END), 2) AS aoa_deg,
	CASE
		WHEN time_s < 180.0 THEN 'Takeoff'
		WHEN time_s > 2780.0 THEN 'Landing'
		WHEN g_volatility > ${turbulenceStdLimit.toFixed(2)} THEN 'Turbulence'
		WHEN delta_alt > 45.0 THEN 'Climb'
		WHEN delta_alt < -45.0 THEN 'Descent'
		ELSE 'Cruise'
	END AS flight_phase,
	CASE
		WHEN ABS(g_force - 1.0) > ${(gLimit - 1.0).toFixed(2)} OR egt_c > ${egtLimit} OR aoa_deg > ${aoaLimit.toFixed(2)}
		THEN 1 ELSE 0
	END AS is_anomaly
FROM windowed
ORDER BY time_s;`;
	},
	analyzeSession: analyzeAerospaceSession,
	analyzeAlerts: (result, params, rangeFilter) => {
		const { gForceLimit: gLimit, egtLimit, aoaLimit } = resolveParams(AEROSPACE_CONTROLS, params);
		const gDeltaLimit = Number((gLimit - 1.0).toFixed(2));
		const gLowerLimit = 1.0 - gDeltaLimit;
		const xArr = result.columnData.time_s;
		const gArr = result.columnData.g_force;
		const egtArr = result.columnData.egt_c;
		const aoaArr = result.columnData.aoa_deg;
		const phaseArr = result.columnData.flight_phase;

		const defs: Record<string, AlertCategoryDef> = {
			"compound-excursion": { label: "Compound G-Load & EGT", description: `Simultaneous G-load (±${gLimit.toFixed(2)} G) and EGT (> ${egtLimit} °C) excursion.`, severity: "critical" },
			"egt-overtemp": { label: "EGT Over-Temp", description: `Exhaust Gas Temperature exceeds ${egtLimit} °C hot-section margin.`, severity: "warning" },
			"landing-g-spike": { label: "Landing Touchdown G-Spike", description: `Approach flare or touchdown load exceeds ${gLimit.toFixed(2)} G.`, severity: "warning" },
			"g-load-turbulence": { label: "Turbulence / En-Route G-Load", description: `Vertical load exits ${gLowerLimit.toFixed(2)}–${gLimit.toFixed(2)} G envelope.`, severity: "warning" },
			"aoa-high-alpha": { label: "High-Alpha AoA Exceedance", description: `Angle of attack exceeds ${aoaLimit.toFixed(2)}°, narrowing stall margin.`, severity: "warning" },
			"anomaly-flag": { label: "Flight Telemetry Anomaly", description: "Samples flagged with is_anomaly = 1.", severity: "warning" },
		};
		const order = ["compound-excursion", "egt-overtemp", "landing-g-spike", "g-load-turbulence", "aoa-high-alpha", "anomaly-flag"];
		const episodes = collectFlagEpisodes(xArr, result.columnData.is_anomaly, gArr ?? egtArr ?? aoaArr, result.rowCount, 15, 60, "max", rangeFilter);

		const alerts = episodes.map((ep, idx) => {
			const gS = computeEpisodeStats(gArr, ep.indices);
			const egtS = computeEpisodeStats(egtArr, ep.indices);
			const aoaS = computeEpisodeStats(aoaArr, ep.indices);
			const altS = computeEpisodeStats(result.columnData.altitude_ft, ep.indices);
			const n1S = computeEpisodeStats(result.columnData.n1_pct, ep.indices);
			const phase = getDominantStringValue(phaseArr, ep.indices);
			const gHit = gArr ? countMatchingInEpisode(ep.indices, (i) => Math.abs(Number(gArr[i]) - 1.0) > gDeltaLimit) : 0;
			const egtHit = egtArr ? countMatchingInEpisode(ep.indices, (i) => Number(egtArr[i]) > egtLimit) : 0;
			const aoaHit = aoaArr ? countMatchingInEpisode(ep.indices, (i) => Number(aoaArr[i]) > aoaLimit) : 0;
			const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, "s");

			const peakIndex =
				egtHit > 0 && gHit === 0 && egtArr
					? findPeakIndex(ep.indices, (i) => Number(egtArr[i]), ep.peakIndex)
					: aoaHit > 0 && gHit === 0 && egtHit === 0 && aoaArr
						? findPeakIndex(ep.indices, (i) => Number(aoaArr[i]), ep.peakIndex)
						: gArr
							? findPeakIndex(
									ep.indices,
									(i) =>
										Math.abs(Number(gArr[i]) - 1.0) / Math.max(gDeltaLimit, 0.05) +
										(egtArr && Number(egtArr[i]) > egtLimit ? (Number(egtArr[i]) - egtLimit) / 40 + 0.5 : 0),
									ep.peakIndex,
								)
							: ep.peakIndex;

			let categoryId = "anomaly-flag";
			let severity: InsightSeverity = "warning";
			let title = `${phase ? `${phase} · ` : ""}Flight Anomaly #${idx + 1}`;
			let metricBadge = `${ep.pointCount} pts`;
			let explanation = `${ep.pointCount.toLocaleString()} samples across ${rangeText} triggered is_anomaly = 1.`;
			let cause = "Telemetry exceeded structural G-load, AoA, or propulsion EGT limits.";
			let recommendation = "Cross-check airspeed, thrust setting, and vertical speed.";

			if (gHit > 0 && egtHit > 0 && gS && egtS) {
				categoryId = "compound-excursion";
				severity = "critical";
				title = `${phase ?? "Cruise"} Compound G-Load & EGT Excursion`;
				metricBadge = `${gS.max.toFixed(2)} G · ${egtS.max.toFixed(0)} °C`;
				explanation = `Across ${rangeText}, ${gHit} samples exceeded ±${gLimit.toFixed(2)} G and ${egtHit} exceeded ${egtLimit} °C.`;
				cause = `Severe atmospheric shear overlapped an EGT thermal surge peaking at ${egtS.max.toFixed(0)} °C.`;
				recommendation = "Slow to Va / M0.76, stabilize thrust manually, and request a flight-level change.";
			} else if (egtHit > 0 && egtS) {
				categoryId = "egt-overtemp";
				severity = egtS.max - egtLimit >= 35 ? "critical" : "warning";
				title = `${phase ?? "Engine"} EGT Over-Temperature`;
				metricBadge = `${egtS.max.toFixed(0)} °C (+${(egtS.max - egtLimit).toFixed(0)} °C)`;
				explanation = `${egtHit.toLocaleString()} samples across ${rangeText} exceeded ${egtLimit} °C, peaking at ${egtS.max.toFixed(1)} °C.`;
				cause = `High thrust demand${n1S ? ` (${n1S.max.toFixed(0)}% N1)` : ""} elevated exhaust temperatures past continuous margin.`;
				recommendation = "Reduce thrust to climb/cruise derate and schedule hot-section borescope if > 30 °C over.";
			} else if (gHit > 0 && gS) {
				const isLanding = phase === "Landing" || ep.rawStartX >= 2780;
				const maxDeltaG = Math.max(Math.abs(gS.max - 1.0), Math.abs(1.0 - gS.min));
				categoryId = isLanding ? "landing-g-spike" : "g-load-turbulence";
				severity = maxDeltaG >= gDeltaLimit + 0.15 ? "critical" : "warning";
				title = isLanding ? "Landing Flare & Touchdown G-Spike" : `${phase ?? "Cruise"} Turbulence G-Load Bust`;
				const peakDisp = Math.abs(gS.max - 1.0) >= Math.abs(1.0 - gS.min) ? gS.max : gS.min;
				metricBadge = `${peakDisp.toFixed(2)} G`;
				explanation = `${gHit.toLocaleString()} samples across ${rangeText} exited ${gLowerLimit.toFixed(2)}–${gLimit.toFixed(2)} G.`;
				cause = isLanding ? "Firm sink rate on final approach concentrated landing-gear shock loads." : "Clear-air turbulence wind shear drove rapid vertical acceleration oscillations.";
				recommendation = isLanding ? "Flare earlier near 30 ft RA and inspect main gear load logs." : "Slow to Va turbulence speed and exit shear altitude band.";
			} else if (aoaHit > 0 && aoaS) {
				categoryId = "aoa-high-alpha";
				severity = aoaS.max - aoaLimit >= 0.6 ? "critical" : "warning";
				title = `${phase ?? "Flight"} High-Alpha AoA Excursion`;
				metricBadge = `${aoaS.max.toFixed(2)}° (+${(aoaS.max - aoaLimit).toFixed(2)}°)`;
				explanation = `${aoaHit.toLocaleString()} samples across ${rangeText} exceeded ${aoaLimit.toFixed(2)}° AoA.`;
				cause = `Pitch demand during ${phase ?? "flight"} eroded stall-margin headroom.`;
				recommendation = "Lower nose pitch smoothly or add thrust to restore airspeed margin.";
			}

			return buildEpisodeAlert(ep, defs, {
				id: `aero-alert-${idx}`,
				categoryId,
				title,
				severity,
				peakIndex,
				metricBadge,
				thresholdLabel: `|G-1| > ${gDeltaLimit.toFixed(2)} | EGT > ${egtLimit} °C | AoA > ${aoaLimit.toFixed(2)}°`,
				telemetryFacts: compactFacts([
					["Samples", ep.pointCount.toLocaleString()],
					["Window", rangeText],
					["Phase", phase],
					["G-Range", gS ? `${gS.min.toFixed(2)}–${gS.max.toFixed(2)} G` : null],
					["Peak EGT", egtS ? `${egtS.max.toFixed(0)} °C` : null],
					["Peak AoA", aoaS ? `${aoaS.max.toFixed(2)}°` : null],
					["Altitude", altS ? `${Math.round(altS.avg).toLocaleString()} ft` : null],
				]),
				explanation,
				cause,
				recommendation,
			});
		});

		return assembleAlertReport("Aerospace Flight Alerts", `Flagged when |g_force - 1| > ${gDeltaLimit.toFixed(2)} G, egt_c > ${egtLimit} °C, or aoa_deg > ${aoaLimit.toFixed(2)}°`, defs, order, alerts);
	},
};
