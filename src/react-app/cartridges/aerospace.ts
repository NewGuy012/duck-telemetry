import type { DomainConfig } from "../types/telemetry";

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
	controls: [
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
	],
	spatial: {
		title: "Flight Path Trajectory (km)",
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
		],
	},
	traces: [
		{
			column: "altitude_ft",
			label: "Altitude",
			unit: "ft",
			color: "#818cf8",
			areaFill: true,
			yMin: 0,
			yMax: 38000,
		},
		{
			column: "airspeed_kts",
			label: "Airspeed",
			unit: "kts",
			color: "#22d3ee",
			yMin: 0,
			yMax: 520,
		},
		{
			column: "g_force",
			label: "G-Force",
			unit: "G",
			color: "#f59e0b",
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
			yMin: 500,
			yMax: 900,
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
	END, 1) AS egt_c
FROM seq;
`.trim(),
	buildQuery: (params) => {
		const gLimit = Number((params.gForceLimit ?? 1.55).toFixed(2));
		const egtLimit = Math.round(params.egtLimit ?? 810);

		return `WITH windowed AS (
	SELECT
		time_s,
		x,
		y,
		altitude_ft,
		airspeed_kts,
		g_force,
		egt_c,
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
};
