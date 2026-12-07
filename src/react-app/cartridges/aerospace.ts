import type {
	ControlDef,
	DomainConfig,
	EngineeringInsight,
	InsightSeverity,
	QueryResult,
	SessionAnalysis,
	TelemetryAlert,
	TelemetryKpi,
	XRangeFilter,
} from "../types/telemetry";
import {
	type AlertCategoryDef,
	assembleAlertReport,
	collectFlagEpisodes,
	computeAxisRangeStats,
	computeEpisodeStats,
	countAxisMatches,
	countMatchingInEpisode,
	findExtremeWindow,
	findFlagClusters,
	formatAxisRange,
	formatMetricSuffix,
	getDominantStringValue,
	integrateTrapezoid,
	resolveParams,
} from "./analysisHelpers";

const AEROSPACE_CONTROLS: ControlDef[] = [
	{
		id: "gForceLimit",
		label: "G-Load Limit",
		min: 1.2,
		max: 2.5,
		step: 0.05,
		defaultValue: 1.55,
		unit: "G",
		format: (v) => `±${v.toFixed(2)} G`,
	},
	{
		id: "egtLimit",
		label: "EGT Limit",
		min: 720,
		max: 900,
		step: 10,
		defaultValue: 810,
		unit: "°C",
	},
	{
		id: "turbulenceStdLimit",
		label: "Turbulence σ",
		min: 0.04,
		max: 0.25,
		step: 0.01,
		defaultValue: 0.1,
		unit: "G",
		format: (v) => `σ > ${v.toFixed(2)} G`,
	},
	{
		id: "aoaLimit",
		label: "AoA Limit",
		min: 4.5,
		max: 7.5,
		step: 0.25,
		defaultValue: 6.75,
		unit: "deg",
		format: (v) => `${v.toFixed(2)}°`,
	},
];

function analyzeAerospaceSession(
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	const insights: EngineeringInsight[] = [];
	const kpis: TelemetryKpi[] = [];
	const xArr = result.columnData.time_s;
	if (!xArr || result.rowCount === 0) return { kpis, insights };

	const {
		gForceLimit: gLimit,
		egtLimit,
		turbulenceStdLimit,
		aoaLimit,
	} = resolveParams(AEROSPACE_CONTROLS, params);

	// KPI Strip
	const phaseArr = result.columnData.flight_phase;
	if (phaseArr) {
		const { matched: turbPts, total } = countAxisMatches(
			xArr,
			result.rowCount,
			(i) => String(phaseArr[i]) === "Turbulence",
			rangeFilter,
		);
		const phaseCounts = new Map<string, number>();
		for (let i = 0; i < Math.min(result.rowCount, xArr.length, phaseArr.length); i++) {
			const xv = Number(xArr[i]);
			if (!Number.isFinite(xv)) continue;
			if (rangeFilter && (xv < rangeFilter.startVal || xv > rangeFilter.endVal)) continue;
			const p = String(phaseArr[i] ?? "");
			if (p) phaseCounts.set(p, (phaseCounts.get(p) ?? 0) + 1);
		}
		let topPhase = "Cruise";
		let topCount = 0;
		for (const [phase, cnt] of phaseCounts) {
			if (cnt > topCount) {
				topCount = cnt;
				topPhase = phase;
			}
		}
		const turbPct = total > 0 ? (turbPts / total) * 100 : 0;
		kpis.push({
			id: "aero-kpi-phase",
			label: "Dominant Phase",
			value: topPhase,
			detail: `Turb ${turbPct.toFixed(1)}% (σ > ${turbulenceStdLimit.toFixed(2)} G)`,
			tone: turbPct > 15 ? "warning" : "neutral",
		});
	}

	const altStats = computeAxisRangeStats(
		result.columnData.altitude_ft,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	const machStats = computeAxisRangeStats(
		result.columnData.mach,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	if (altStats) {
		kpis.push({
			id: "aero-kpi-alt",
			label: "Peak Altitude",
			value: `${Math.round(altStats.max).toLocaleString()} ft`,
			detail: machStats ? `Max M${machStats.max.toFixed(2)}` : undefined,
			tone: "neutral",
		});
	}

	const gStats = computeAxisRangeStats(
		result.columnData.g_force,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	if (gStats) {
		const gDelta = gLimit - 1.0;
		const breached = gStats.max > gLimit || gStats.min < 1.0 - gDelta;
		kpis.push({
			id: "aero-kpi-g",
			label: "G-Load Envelope",
			value: `${gStats.min.toFixed(2)}–${gStats.max.toFixed(2)} G`,
			detail: `Limit ±${gLimit.toFixed(2)} G`,
			tone: breached ? "critical" : "positive",
		});
	}

	const fuelBurnLb = integrateTrapezoid(
		xArr,
		result.columnData.fuel_flow_pph,
		result.rowCount,
		1 / 3600,
		rangeFilter,
	);
	if (fuelBurnLb !== null) {
		kpis.push({
			id: "aero-kpi-fuel",
			label: "Est. Fuel Burn",
			value: `${Math.round(fuelBurnLb).toLocaleString()} lb`,
			detail: `${Math.round(fuelBurnLb * 0.453592).toLocaleString()} kg`,
			tone: "neutral",
		});
	}

	// Engineering POIs (slice-aware)
	const cruiseBounds = { minX: 400, maxX: 2600 };
	const cruiseAnomaly = findFlagClusters(
		xArr,
		result.columnData.is_anomaly,
		result.columnData.g_force,
		result.rowCount,
		80,
		60,
		"max",
		rangeFilter,
	).find((c) => c.startX >= 400 && c.endX <= 2600);

	const turbPeak =
		cruiseAnomaly ??
		findExtremeWindow(
			xArr,
			result.columnData.g_force,
			result.rowCount,
			"max",
			120,
			cruiseBounds,
			rangeFilter,
		);

	if (turbPeak) {
		insights.push({
			id: "aero-turbulence",
			title: "Cruise Clear-Air Turbulence",
			severity: turbPeak.peakValue > gLimit ? "critical" : "warning",
			metricBadge: `${turbPeak.peakValue.toFixed(2)} G peak`,
			startX: turbPeak.startX,
			endX: turbPeak.endX,
			peakIndex: turbPeak.peakIndex,
			issue: `Rapid vertical load oscillation exceeds the ±${gLimit.toFixed(2)} G envelope in cruise, elevating airframe fatigue and stall-margin variance.`,
			solutions:
				"Slow to turbulence penetration speed (Va / M0.76), request a ±2,000 ft flight level change out of shear layer, and stabilize thrust manually.",
		});
	}

	const egtPeak = findExtremeWindow(
		xArr,
		result.columnData.egt_c,
		result.rowCount,
		"max",
		90,
		undefined,
		rangeFilter,
	);
	if (egtPeak) {
		insights.push({
			id: "aero-egt-peak",
			title: "Exhaust Gas Over-Temp Excursion",
			severity: egtPeak.peakValue > egtLimit ? "critical" : "info",
			metricBadge: `${egtPeak.peakValue.toFixed(0)} °C (limit ${egtLimit} °C)`,
			startX: egtPeak.startX,
			endX: egtPeak.endX,
			peakIndex: egtPeak.peakIndex,
			issue:
				egtPeak.peakValue > egtLimit
					? `EGT rises ${(egtPeak.peakValue - egtLimit).toFixed(0)} °C above the ${egtLimit} °C threshold, accelerating high-pressure turbine blade thermal creep.`
					: `Peak EGT remains within the ${egtLimit} °C limit, though localized thermal loading peaks under sustained high thrust.`,
			solutions:
				"Reduce thrust setting from MCT to climb/cruise derate, shed non-essential bleed-air loads, and schedule hot-section borescope inspection.",
		});
	}

	const aoaPeak = findExtremeWindow(
		xArr,
		result.columnData.aoa_deg,
		result.rowCount,
		"max",
		70,
		undefined,
		rangeFilter,
	);
	if (aoaPeak) {
		const phaseText = phaseArr?.[aoaPeak.peakIndex]
			? ` · ${String(phaseArr[aoaPeak.peakIndex])}`
			: "";
		const exceedsAoa = aoaPeak.peakValue > aoaLimit;
		insights.push({
			id: "aero-aoa-peak",
			title: exceedsAoa ? "High-Alpha AoA Exceedance" : "Peak Angle of Attack",
			severity: exceedsAoa ? "warning" : "info",
			metricBadge: `${aoaPeak.peakValue.toFixed(2)}° (limit ${aoaLimit.toFixed(2)}°)${phaseText}`,
			startX: aoaPeak.startX,
			endX: aoaPeak.endX,
			peakIndex: aoaPeak.peakIndex,
			issue: exceedsAoa
				? `Angle of attack reaches ${aoaPeak.peakValue.toFixed(2)}° (> ${aoaLimit.toFixed(2)}° limit), eroding stall margin under pitch rotation or gust load.`
				: `Peak angle of attack stays within the ${aoaLimit.toFixed(2)}° envelope at ${aoaPeak.peakValue.toFixed(2)}°.`,
			solutions:
				"Trim pitch attitude smoothly, verify airspeed stays above Vls + 15 kts in gusts, and avoid abrupt flare back-pressure.",
		});
	}

	const takeoffEgt = findExtremeWindow(
		xArr,
		result.columnData.egt_c,
		result.rowCount,
		"max",
		75,
		{ minX: 0, maxX: 300 },
		rangeFilter,
	);
	if (takeoffEgt) {
		const n1Text = formatMetricSuffix(
			result.columnData.n1_pct,
			takeoffEgt.peakIndex,
			(v) => `${v.toFixed(0)}% N1`,
		);
		insights.push({
			id: "aero-takeoff-thermal",
			title: "Takeoff Thrust Thermal Peak",
			severity: takeoffEgt.peakValue > egtLimit ? "warning" : "info",
			metricBadge: `${takeoffEgt.peakValue.toFixed(0)} °C${n1Text}`,
			startX: takeoffEgt.startX,
			endX: takeoffEgt.endX,
			peakIndex: takeoffEgt.peakIndex,
			issue:
				"High takeoff N1 power in dense low-altitude air drives elevated EGT and peak fuel-burn rate during initial climb.",
			solutions:
				"Use assumed-temperature flex takeoff derate when runway margin permits and engage climb thrust promptly at acceleration altitude.",
		});
	}

	const landingG = findExtremeWindow(
		xArr,
		result.columnData.g_force,
		result.rowCount,
		"max",
		60,
		{ minX: 2650, maxX: 3000 },
		rangeFilter,
	);
	if (landingG) {
		insights.push({
			id: "aero-touchdown",
			title: "Landing Flare & Touchdown Spike",
			severity: landingG.peakValue > gLimit ? "warning" : "info",
			metricBadge: `${landingG.peakValue.toFixed(2)} G touchdown`,
			startX: landingG.startX,
			endX: landingG.endX,
			peakIndex: landingG.peakIndex,
			issue:
				"Firm touchdown sink rate followed by reverse-thrust spool-up concentrates shock loads on main landing gear and raises EGT.",
			solutions:
				"Initiate flare slightly earlier around 30 ft RA, hold nose attitude smoothly through touchdown, and modulate reverse thrust cleanly.",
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
	spatial: {
		title: "Flight Path Trajectory (km)",
		description:
			"2D ground track across all 6 flight phases colored by selected metric. Red markers indicate G-load or EGT threshold anomalies.",
		xColumn: "x",
		yColumn: "y",
		defaultColorColumn: "altitude_ft",
		closedLoop: false,
		flagColumn: "is_anomaly",
		flagLabel: "anomalies",
		flagColor: "#f43f5e",
		colorOptions: [
			{
				column: "altitude_ft",
				label: "Altitude",
				unit: "ft",
				scale: "sequential",
			},
			{
				column: "g_force",
				label: "Vertical G-Load",
				unit: "G",
				scale: "sequential",
			},
			{
				column: "egt_c",
				label: "EGT Temp",
				unit: "°C",
				scale: "sequential",
			},
			{
				column: "vertical_speed_fpm",
				label: "Vertical Speed",
				unit: "ft/min",
				scale: "diverging",
			},
			{
				column: "mach",
				label: "Mach Number",
				unit: "M",
				scale: "sequential",
			},
		],
	},
	traces: [
		{
			column: "altitude_ft",
			label: "Altitude",
			unit: "ft",
			color: "#818cf8",
			defaultVisible: true,
			areaFill: true,
			yMin: 0,
			yMax: 38000,
		},
		{
			column: "airspeed_kts",
			label: "Airspeed",
			unit: "kts",
			color: "#22d3ee",
			defaultVisible: true,
			yMin: 0,
			yMax: 520,
		},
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
		},
		{
			column: "vertical_speed_fpm",
			label: "Vertical Speed",
			unit: "ft/min",
			color: "#38bdf8",
			defaultVisible: false,
			zeroLine: true,
		},
		{
			column: "mach",
			label: "Mach Number",
			unit: "M",
			color: "#a78bfa",
			defaultVisible: false,
			yMin: 0,
			yMax: 0.95,
		},
		{
			column: "n1_pct",
			label: "Engine N1 Thrust",
			unit: "%",
			color: "#34d399",
			defaultVisible: false,
			areaFill: true,
			yMin: 0,
			yMax: 105,
		},
		{
			column: "fuel_flow_pph",
			label: "Fuel Flow",
			unit: "lb/hr",
			color: "#facc15",
			defaultVisible: false,
			areaFill: true,
		},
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
		},
	],
	initSql: `
CREATE OR REPLACE TABLE flight_log AS
WITH seq AS (
	SELECT i, (i * 0.1)::DOUBLE AS time_s
	FROM generate_series(0, 29999) AS s(i)
)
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
		const {
			gForceLimit: gLimit,
			egtLimit,
			turbulenceStdLimit,
			aoaLimit,
		} = resolveParams(AEROSPACE_CONTROLS, params);

		return `WITH windowed AS (
	SELECT
		time_s,
		x,
		y,
		altitude_ft,
		airspeed_kts,
		g_force,
		egt_c,
		n1_pct,
		AVG(altitude_ft) OVER (
			ORDER BY time_s
			ROWS BETWEEN 40 PRECEDING AND 40 FOLLOWING
		) AS smooth_alt_ft,
		COALESCE(
			LEAD(altitude_ft, 20) OVER (ORDER BY time_s) - LAG(altitude_ft, 20) OVER (ORDER BY time_s),
			0.0
		) AS delta_alt,
		STDDEV(g_force) OVER (
			ORDER BY time_s
			ROWS BETWEEN 60 PRECEDING AND 60 FOLLOWING
		) AS g_volatility
	FROM flight_log
)
SELECT
	time_s,
	x,
	y,
	ROUND(smooth_alt_ft, 1) AS altitude_ft,
	airspeed_kts,
	g_force,
	egt_c,
	ROUND(delta_alt * 15.0, 0) AS vertical_speed_fpm,
	ROUND((airspeed_kts * (1.0 + smooth_alt_ft * 0.000014)) / 661.5, 3) AS mach,
	n1_pct,
	ROUND((n1_pct * 122.0) * EXP(-smooth_alt_ft / 42000.0), 0) AS fuel_flow_pph,
	ROUND(GREATEST(0.0,
		CASE
			WHEN time_s < 55.0 THEN 0.5
			WHEN time_s < 750.0 THEN 6.2 + (g_force - 1.0) * 4.5
			WHEN time_s < 2050.0 THEN 2.4 + (g_force - 1.0) * 4.2
			WHEN time_s < 2915.0 THEN 4.8 + (g_force - 1.0) * 4.0
			ELSE 0.8
		END
	), 2) AS aoa_deg,
	CASE
		WHEN time_s < 180.0 THEN 'Takeoff'
		WHEN time_s > 2780.0 THEN 'Landing'
		WHEN g_volatility > ${turbulenceStdLimit.toFixed(2)} THEN 'Turbulence'
		WHEN delta_alt > 45.0 THEN 'Climb'
		WHEN delta_alt < -45.0 THEN 'Descent'
		ELSE 'Cruise'
	END AS flight_phase,
	CASE
		WHEN ABS(g_force - 1.0) > ${(gLimit - 1.0).toFixed(2)}
			OR egt_c > ${egtLimit}
			OR aoa_deg > ${aoaLimit.toFixed(2)}
		THEN 1 ELSE 0
	END AS is_anomaly
FROM windowed
ORDER BY time_s;`;
	},
	analyzeResults: (result, params) =>
		analyzeAerospaceSession(result, params).insights,
	analyzeSession: (result, params, rangeFilter) =>
		analyzeAerospaceSession(result, params, rangeFilter),
	analyzeAlerts: (result, params, rangeFilter) => {
		const { gForceLimit: gLimit, egtLimit, aoaLimit } = resolveParams(
			AEROSPACE_CONTROLS,
			params,
		);
		const gDeltaLimit = Number((gLimit - 1.0).toFixed(2));
		const gLowerLimit = 1.0 - gDeltaLimit;
		const xArr = result.columnData.time_s;
		const flagArr = result.columnData.is_anomaly;
		const gArr = result.columnData.g_force;
		const egtArr = result.columnData.egt_c;
		const aoaArr = result.columnData.aoa_deg;
		const phaseArr = result.columnData.flight_phase;

		const categoryDefs: Record<string, AlertCategoryDef> = {
			"compound-excursion": {
				label: "Compound G-Load & EGT",
				description: `Simultaneous vertical acceleration exceedance (±${gLimit.toFixed(2)} G) and exhaust gas over-temperature (> ${egtLimit} °C) in the same flight event.`,
				severity: "critical",
			},
			"egt-overtemp": {
				label: "EGT Over-Temp",
				description: `Exhaust Gas Temperature exceeds the ${egtLimit} °C limit, elevating turbine hot-section thermal stress and blade creep risk.`,
				severity: "warning",
			},
			"g-load-turbulence": {
				label: "Turbulence / En-Route G-Load",
				description: `Vertical load factor exits the ${gLowerLimit.toFixed(2)}–${gLimit.toFixed(2)} G envelope during climb, cruise, or descent gusts.`,
				severity: "warning",
			},
			"landing-g-spike": {
				label: "Landing Touchdown G-Spike",
				description: `Vertical deceleration impulse during approach flare or touchdown exceeds the ${gLimit.toFixed(2)} G structural limit.`,
				severity: "warning",
			},
			"aoa-high-alpha": {
				label: "High-Alpha AoA Exceedance",
				description: `Angle of attack exceeds ${aoaLimit.toFixed(2)}°, narrowing stall margin during rotation, climb, or flare.`,
				severity: "warning",
			},
			"anomaly-flag": {
				label: "Flight Telemetry Anomaly",
				description: "Samples flagged with is_anomaly = 1 under active flight rules.",
				severity: "warning",
			},
		};
		const categoryOrder = [
			"compound-excursion",
			"egt-overtemp",
			"landing-g-spike",
			"g-load-turbulence",
			"aoa-high-alpha",
			"anomaly-flag",
		];

		const episodes = collectFlagEpisodes(
			xArr,
			flagArr,
			gArr ?? egtArr ?? aoaArr,
			result.rowCount,
			15,
			60,
			"max",
			rangeFilter,
		);

		const alerts: TelemetryAlert[] = episodes.map((ep, idx) => {
			const gStats = computeEpisodeStats(gArr, ep.indices);
			const egtStats = computeEpisodeStats(egtArr, ep.indices);
			const aoaStats = computeEpisodeStats(aoaArr, ep.indices);
			const altStats = computeEpisodeStats(
				result.columnData.altitude_ft,
				ep.indices,
			);
			const n1Stats = computeEpisodeStats(result.columnData.n1_pct, ep.indices);
			const dominantPhase = getDominantStringValue(phaseArr, ep.indices);

			const gCount = gArr
				? countMatchingInEpisode(ep.indices, (i) => {
						const v = Number(gArr[i]);
						return Number.isFinite(v) && Math.abs(v - 1.0) > gDeltaLimit;
					})
				: 0;
			const egtCount = egtArr
				? countMatchingInEpisode(ep.indices, (i) => {
						const v = Number(egtArr[i]);
						return Number.isFinite(v) && v > egtLimit;
					})
				: 0;
			const aoaCount = aoaArr
				? countMatchingInEpisode(ep.indices, (i) => {
						const v = Number(aoaArr[i]);
						return Number.isFinite(v) && v > aoaLimit;
					})
				: 0;

			// Pick worst anomaly index within episode based on active violation type
			let peakIndex = ep.peakIndex;
			if (egtCount > 0 && gCount === 0 && egtArr) {
				let bestEgt = Number.NEGATIVE_INFINITY;
				for (const i of ep.indices) {
					const v = Number(egtArr[i]);
					if (Number.isFinite(v) && v > bestEgt) {
						bestEgt = v;
						peakIndex = i;
					}
				}
			} else if (aoaCount > 0 && gCount === 0 && egtCount === 0 && aoaArr) {
				let bestAoa = Number.NEGATIVE_INFINITY;
				for (const i of ep.indices) {
					const v = Number(aoaArr[i]);
					if (Number.isFinite(v) && v > bestAoa) {
						bestAoa = v;
						peakIndex = i;
					}
				}
			} else if (gArr) {
				let bestScore = Number.NEGATIVE_INFINITY;
				for (const i of ep.indices) {
					const gv = Number(gArr[i]);
					const gScore = Number.isFinite(gv)
						? Math.abs(gv - 1.0) / Math.max(gDeltaLimit, 0.05)
						: 0;
					const ev = egtArr ? Number(egtArr[i]) : Number.NaN;
					const eScore =
						Number.isFinite(ev) && ev > egtLimit
							? (ev - egtLimit) / 40.0 + 0.5
							: 0;
					const score = gScore + eScore;
					if (score > bestScore) {
						bestScore = score;
						peakIndex = i;
					}
				}
			}

			const maxDeltaG = gStats
				? Math.max(Math.abs(gStats.max - 1.0), Math.abs(1.0 - gStats.min))
				: 0;
			const gDescription = gStats
				? gStats.max > gLimit && gStats.min < gLowerLimit
					? `oscillates between ${gStats.min.toFixed(2)} G and ${gStats.max.toFixed(2)} G (breaching both ${gLowerLimit.toFixed(2)} G lower and ${gLimit.toFixed(2)} G upper bounds)`
					: gStats.min < gLowerLimit
						? `drops to ${gStats.min.toFixed(2)} G (below the ${gLowerLimit.toFixed(2)} G negative-gust limit)`
						: `spikes to ${gStats.max.toFixed(2)} G (above the ${gLimit.toFixed(2)} G upper limit)`
				: "violates the G-load envelope";

			const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, "s");
			const phasePrefix = dominantPhase ? `${dominantPhase} · ` : "";

			let categoryId = "anomaly-flag";
			let severity: InsightSeverity = "warning";
			let title = `${phasePrefix}Flight Anomaly #${idx + 1}`;
			let metricBadge = `${ep.pointCount} pts`;
			let explanation = `${ep.pointCount.toLocaleString()} samples across ${rangeText} triggered the anomaly flag.`;
			let cause =
				"Telemetry exceeded configured structural G-load, AoA, or propulsion EGT thresholds.";
			let recommendation =
				"Review flight phase context and cross-check airspeed, thrust setting, and vertical speed.";

			if (gCount > 0 && egtCount > 0 && gStats && egtStats) {
				categoryId = "compound-excursion";
				severity = "critical";
				title = `${dominantPhase ?? "Cruise"} Compound G-Load & EGT Excursion`;
				metricBadge = `${gStats.max.toFixed(2)} G · ${egtStats.max.toFixed(0)} °C`;
				explanation = `Across ${rangeText} (${ep.pointCount.toLocaleString()} samples), ${gCount} samples exceeded ±${gLimit.toFixed(2)} G and ${egtCount} samples exceeded ${egtLimit} °C simultaneously.`;
				cause = `Severe atmospheric shear (${gDescription}) overlapped an EGT thermal surge peaking at ${egtStats.max.toFixed(0)} °C (+${(egtStats.max - egtLimit).toFixed(0)} °C above limit).`;
				recommendation =
					"Slow to turbulence penetration speed (Va / M0.76), stabilize thrust manually to trim EGT below limit, and request a flight-level change out of shear.";
			} else if (egtCount > 0 && egtStats) {
				categoryId = "egt-overtemp";
				const over = egtStats.max - egtLimit;
				severity = over >= 35 ? "critical" : "warning";
				title = `${dominantPhase ?? "Engine"} EGT Over-Temperature`;
				metricBadge = `${egtStats.max.toFixed(0)} °C (+${over.toFixed(0)} °C)`;
				explanation = `${egtCount.toLocaleString()} samples across ${rangeText} exceeded the ${egtLimit} °C EGT threshold, peaking at ${egtStats.max.toFixed(1)} °C${aoaCount > 0 && aoaStats ? ` (with AoA reaching ${aoaStats.max.toFixed(2)}°)` : ""}.`;
				cause = `High thrust demand${n1Stats ? ` (up to ${n1Stats.max.toFixed(0)}% N1)` : ""}${dominantPhase === "Takeoff" ? " during dense low-altitude takeoff climb" : ""} elevated turbine exhaust temperatures past continuous margin.`;
				recommendation =
					"Reduce thrust from MCT to climb/cruise derate, shed non-essential bleed-air loads, and schedule hot-section borescope inspection if margin exceeded by > 30 °C.";
			} else if (gCount > 0 && gStats) {
				const isLanding = dominantPhase === "Landing" || ep.rawStartX >= 2780;
				categoryId = isLanding ? "landing-g-spike" : "g-load-turbulence";
				severity = maxDeltaG >= gDeltaLimit + 0.15 ? "critical" : "warning";
				title = isLanding
					? "Landing Flare & Touchdown G-Spike"
					: gStats.min < gLowerLimit && gStats.max <= gLimit
						? `${dominantPhase ?? "Cruise"} Unloaded Gust (-ΔG)`
						: `${dominantPhase ?? "Cruise"} Turbulence G-Load Bust`;
				const peakDisp =
					Math.abs(gStats.max - 1.0) >= Math.abs(1.0 - gStats.min)
						? gStats.max
						: gStats.min;
				metricBadge = `${peakDisp.toFixed(2)} G`;
				explanation = `${gCount.toLocaleString()} samples across ${rangeText} exited the ${gLowerLimit.toFixed(2)}–${gLimit.toFixed(2)} G band; load factor ${gDescription}${aoaCount > 0 && aoaStats ? ` (peak AoA ${aoaStats.max.toFixed(2)}°)` : ""}.`;
				cause = isLanding
					? "Firm sink rate on final approach concentrated vertical shock into main landing gear during touchdown and reverse-thrust spool-up."
					: "Clear-air turbulence wind shear drove rapid vertical acceleration oscillations outside normal structural comfort limits.";
				recommendation = isLanding
					? "Initiate flare slightly earlier near 30 ft RA, hold pitch attitude smoothly through touchdown, and inspect landing gear load logs."
					: "Slow to Va turbulence penetration speed, disengage aggressive altitude-hold autopilot modes if needed, and exit the shear altitude band.";
			} else if (aoaCount > 0 && aoaStats) {
				categoryId = "aoa-high-alpha";
				const overAoa = aoaStats.max - aoaLimit;
				severity = overAoa >= 0.6 ? "critical" : "warning";
				title = `${dominantPhase ?? "Flight"} High-Alpha AoA Excursion`;
				metricBadge = `${aoaStats.max.toFixed(2)}° (+${overAoa.toFixed(2)}°)`;
				explanation = `${aoaCount.toLocaleString()} samples across ${rangeText} exceeded the ${aoaLimit.toFixed(2)}° AoA limit, peaking at ${aoaStats.max.toFixed(2)}°.`;
				cause = `Pitch demand during ${dominantPhase ?? "climb/rotation"} increased angle of attack above the ${aoaLimit.toFixed(2)}° protection threshold.`;
				recommendation =
					"Lower nose pitch smoothly or add thrust to increase airspeed and restore stall-margin headroom.";
			}

			const facts: Array<{ label: string; value: string }> = [
				{ label: "Samples", value: ep.pointCount.toLocaleString() },
				{ label: "Window", value: rangeText },
			];
			if (dominantPhase) facts.push({ label: "Phase", value: dominantPhase });
			if (gStats) {
				facts.push({
					label: "G-Range",
					value: `${gStats.min.toFixed(2)}–${gStats.max.toFixed(2)} G`,
				});
			}
			if (egtStats) {
				facts.push({
					label: "Peak EGT",
					value: `${egtStats.max.toFixed(0)} °C`,
				});
			}
			if (aoaStats) {
				facts.push({
					label: "Peak AoA",
					value: `${aoaStats.max.toFixed(2)}°`,
				});
			}
			if (altStats) {
				facts.push({
					label: "Altitude",
					value: `${Math.round(altStats.avg).toLocaleString()} ft`,
				});
			}

			return {
				id: `aero-alert-${idx}`,
				categoryId,
				categoryLabel: categoryDefs[categoryId].label,
				title,
				severity,
				pointCount: ep.pointCount,
				startX: ep.rawStartX,
				endX: ep.rawEndX,
				focusStartX: ep.startX,
				focusEndX: ep.endX,
				peakIndex,
				metricBadge,
				thresholdLabel: `Limits: ${gLowerLimit.toFixed(2)}–${gLimit.toFixed(2)} G | EGT ≤ ${egtLimit} °C | AoA ≤ ${aoaLimit.toFixed(2)}°`,
				telemetryFacts: facts,
				explanation,
				cause,
				recommendation,
			};
		});

		return assembleAlertReport(
			"Flight Anomaly Alerts",
			`Flagged when |g_force − 1.0| > ${gDeltaLimit.toFixed(2)} G (${gLowerLimit.toFixed(2)}–${gLimit.toFixed(2)} G band) OR egt_c > ${egtLimit} °C OR aoa_deg > ${aoaLimit.toFixed(2)}°`,
			categoryDefs,
			categoryOrder,
			alerts,
		);
	},
};
