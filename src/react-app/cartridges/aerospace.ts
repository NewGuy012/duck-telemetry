import type { ControlDef, DomainConfig, EngineeringInsight } from "../types/telemetry";
import {
	findExtremeWindow,
	findFlagClusters,
	formatMetricSuffix,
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
];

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
		const { gForceLimit: gLimit, egtLimit } = resolveParams(
			AEROSPACE_CONTROLS,
			params,
		);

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
		WHEN g_volatility > 0.10 THEN 'Turbulence'
		WHEN delta_alt > 45.0 THEN 'Climb'
		WHEN delta_alt < -45.0 THEN 'Descent'
		ELSE 'Cruise'
	END AS flight_phase,
	CASE
		WHEN ABS(g_force - 1.0) > ${(gLimit - 1.0).toFixed(2)} OR egt_c > ${egtLimit}
		THEN 1 ELSE 0
	END AS is_anomaly
FROM windowed
ORDER BY time_s;`;
	},
	analyzeResults: (result, params) => {
		const insights: EngineeringInsight[] = [];
		const xArr = result.columnData.time_s;
		if (!xArr || result.rowCount === 0) return insights;

		const { gForceLimit: gLimit, egtLimit } = resolveParams(
			AEROSPACE_CONTROLS,
			params,
		);

		const cruiseAnomaly = findFlagClusters(
			xArr,
			result.columnData.is_anomaly,
			result.columnData.g_force,
			result.rowCount,
			80,
			60,
			"max",
		).find((c) => c.startX >= 400 && c.endX <= 2600);

		const turbPeak =
			cruiseAnomaly ??
			findExtremeWindow(
				xArr,
				result.columnData.g_force,
				result.rowCount,
				"max",
				120,
				{ minX: 400, maxX: 2500 },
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

		const takeoffEgt = findExtremeWindow(
			xArr,
			result.columnData.egt_c,
			result.rowCount,
			"max",
			75,
			{ minX: 0, maxX: 300 },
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

		return insights;
	},
};
