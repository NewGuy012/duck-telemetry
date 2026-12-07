import type { DomainConfig } from "../types/telemetry";

export const motorsportCartridge: DomainConfig = {
	id: "motorsport",
	name: "Motorsport",
	codename: "PitWall SQL",
	subtitle: "10,000-pt closed-loop GP telemetry · ASOF JOIN lap delta",
	accentColor: "#22d3ee",
	featureBadge: "ASOF JOIN · Window LAG()",
	xColumn: "distance_m",
	xLabel: "Track Distance",
	xUnit: "m",
	controls: [
		{
			id: "brakeThreshold",
			label: "Brake Threshold",
			min: 20,
			max: 95,
			step: 5,
			defaultValue: 65,
			unit: "%",
			format: (v) => `${v}%`,
		},
		{
			id: "smoothWindow",
			label: "Smoothing",
			min: 1,
			max: 25,
			step: 2,
			defaultValue: 5,
			unit: "pts",
		},
	],
	spatial: {
		title: "Circuit Projection (Lap B vs Lap A)",
		xColumn: "x",
		yColumn: "y",
		defaultColorColumn: "delta_t",
		closedLoop: true,
		flagColumn: "is_braking_zone",
		flagLabel: "brake pts",
		flagColor: "#f43f5e",
		colorOptions: [
			{
				column: "delta_t",
				label: "Delta Time",
				unit: "s",
				scale: "diverging",
			},
			{
				column: "speed_kph",
				label: "Speed",
				unit: "km/h",
				scale: "sequential",
			},
			{
				column: "brake",
				label: "Brake Pressure",
				unit: "%",
				scale: "sequential",
			},
		],
	},
	traces: [
		{
			column: "speed_kph",
			label: "Speed",
			unit: "km/h",
			color: "#22d3ee",
			areaFill: true,
			yMin: 60,
			yMax: 340,
		},
		{
			column: "throttle",
			label: "Throttle",
			unit: "%",
			color: "#34d399",
			areaFill: true,
			yMin: 0,
			yMax: 105,
		},
		{
			column: "brake",
			label: "Brake",
			unit: "%",
			color: "#f43f5e",
			areaFill: true,
			yMin: 0,
			yMax: 105,
			flagColumn: "is_braking_zone",
			flagColor: "#fb7185",
		},
		{
			column: "delta_t",
			label: "Delta Time (B - A)",
			unit: "s",
			color: "#cbd5e1",
			zeroLine: true,
		},
	],
	initSql: `
CREATE OR REPLACE TABLE lap_a AS
WITH raw_pts AS (
	SELECT
		i,
		(2.0 * PI() * i) / 10000.0 AS t,
		380.0 + 145.0 * COS(2.0 * (2.0 * PI() * i / 10000.0) - 0.35)
					+ 90.0 * SIN(3.0 * (2.0 * PI() * i / 10000.0) + 0.25)
					- 60.0 * COS(4.0 * (2.0 * PI() * i / 10000.0))
					+ 35.0 * SIN(5.0 * (2.0 * PI() * i / 10000.0)) AS r
	FROM generate_series(0, 9999) AS s(i)
),
coords AS (
	SELECT i, r * COS(t) AS xr, r * SIN(t) AS yr FROM raw_pts
),
segs AS (
	SELECT
		i, xr, yr,
		SQRT(
			POWER(xr - COALESCE(LAG(xr) OVER (ORDER BY i), xr), 2) +
			POWER(yr - COALESCE(LAG(yr) OVER (ORDER BY i), yr), 2)
		) AS dl
	FROM coords
),
scaled AS (
	SELECT
		i,
		xr * (5000.0 / SUM(dl) OVER ()) AS x,
		yr * (5000.0 / SUM(dl) OVER ()) AS y,
		SUM(dl) OVER (ORDER BY i) * (5000.0 / SUM(dl) OVER ()) AS distance_m
	FROM segs
),
derivs AS (
	SELECT
		i, distance_m, x, y,
		(LEAD(x, 30) OVER (ORDER BY i) - LAG(x, 30) OVER (ORDER BY i)) AS dx,
		(LEAD(y, 30) OVER (ORDER BY i) - LAG(y, 30) OVER (ORDER BY i)) AS dy,
		(LEAD(x, 30) OVER (ORDER BY i) - 2.0 * x + LAG(x, 30) OVER (ORDER BY i)) AS ddx,
		(LEAD(y, 30) OVER (ORDER BY i) - 2.0 * y + LAG(y, 30) OVER (ORDER BY i)) AS ddy
	FROM scaled
),
curv AS (
	SELECT
		i, distance_m, x, y,
		COALESCE(ABS(dx * ddy - dy * ddx) / NULLIF(POWER(dx * dx + dy * dy, 1.5), 0), 0.0) AS kappa
	FROM derivs
),
speed_raw AS (
	SELECT
		i, distance_m, x, y,
		ROUND(320.0 - 235.0 * POWER(LEAST(1.0, kappa / 0.0026), 0.78) + SIN(i * 0.13) * 0.9, 2) AS speed_kph
	FROM curv
),
pedals AS (
	SELECT
		distance_m, x, y, speed_kph,
		COALESCE(LEAD(speed_kph, 80) OVER (ORDER BY distance_m) - speed_kph, 0.0) AS fwd_dv,
		distance_m - COALESCE(LAG(distance_m) OVER (ORDER BY distance_m), 0.0) AS ds
	FROM speed_raw
)
SELECT
	ROUND(distance_m, 3) AS distance_m,
	ROUND(x, 2) AS x,
	ROUND(y, 2) AS y,
	speed_kph,
	ROUND(100.0 * LEAST(1.0, GREATEST(0.0, CASE WHEN fwd_dv < -10.0 THEN 0.0 ELSE 0.96 - GREATEST(0.0, -fwd_dv) * 0.05 END)), 1) AS throttle,
	ROUND(100.0 * LEAST(1.0, GREATEST(0.0, CASE WHEN fwd_dv < -10.0 THEN (-fwd_dv - 8.0) / 52.0 ELSE 0.0 END)), 1) AS brake,
	ROUND(SUM(ds / GREATEST(15.0, speed_kph / 3.6)) OVER (ORDER BY distance_m), 4) AS lap_time_s
FROM pedals;

CREATE OR REPLACE TABLE lap_b AS
WITH shifted AS (
	SELECT
		ROUND(distance_m + 0.23, 3) AS distance_m,
		x,
		y,
		ROUND(speed_kph + 7.5 * SIN(distance_m * 0.0022 - 0.5) + CASE WHEN brake > 35.0 THEN 6.5 ELSE 0.2 END, 2) AS speed_kph,
		throttle,
		ROUND(LEAST(100.0, GREATEST(0.0, COALESCE(LEAD(brake, 10) OVER (ORDER BY distance_m), brake) * 1.05)), 1) AS brake
	FROM lap_a
	WHERE ROWID % 17 != 0
),
deltas AS (
	SELECT *, distance_m - COALESCE(LAG(distance_m) OVER (ORDER BY distance_m), 0.0) AS ds
	FROM shifted
)
SELECT
	distance_m,
	x,
	y,
	speed_kph,
	throttle,
	brake,
	ROUND(SUM(ds / GREATEST(15.0, speed_kph / 3.6)) OVER (ORDER BY distance_m), 4) AS lap_time_s
FROM deltas;
`.trim(),
	buildQuery: (params) => {
		const brakeThreshold = Math.round(params.brakeThreshold ?? 65);
		const smoothWindow = Math.max(1, Math.round(params.smoothWindow ?? 5));
		const halfWindow = Math.floor(smoothWindow / 2);

		return `WITH aligned AS (
	SELECT
		a.distance_m,
		a.x,
		a.y,
		AVG(b.speed_kph) OVER (
			ORDER BY a.distance_m
			ROWS BETWEEN ${halfWindow} PRECEDING AND ${halfWindow} FOLLOWING
		) AS speed_kph,
		b.throttle,
		b.brake,
		ROUND(b.lap_time_s - a.lap_time_s, 4) AS delta_t,
		LAG(b.brake, 1, 0.0) OVER (ORDER BY a.distance_m) AS prev_brake
	FROM lap_a a
	ASOF JOIN lap_b b
		ON a.distance_m >= b.distance_m
)
SELECT
	distance_m,
	x,
	y,
	ROUND(speed_kph, 2) AS speed_kph,
	throttle,
	brake,
	delta_t,
	CASE
		WHEN brake >= ${brakeThreshold}
			AND (brake >= prev_brake * 0.85 OR prev_brake >= ${brakeThreshold})
		THEN 1 ELSE 0
	END AS is_braking_zone
FROM aligned
ORDER BY distance_m;`;
	},
};
