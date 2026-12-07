import type { DomainConfig, EngineeringInsight } from "../types/telemetry";
import { findExtremeWindow, findFlagClusters } from "./analysisHelpers";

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
		description:
			"Closed-loop 5 km track geometry colored by selected metric. Red markers highlight heavy braking zones; white dot marks start/finish.",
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
			{
				column: "lat_g",
				label: "Lateral G",
				unit: "G",
				scale: "diverging",
			},
			{
				column: "speed_delta_kph",
				label: "Speed Delta",
				unit: "km/h",
				scale: "diverging",
			},
		],
	},
	traces: [
		{
			column: "speed_kph",
			label: "Speed",
			unit: "km/h",
			color: "#22d3ee",
			defaultVisible: true,
			areaFill: true,
			yMin: 60,
			yMax: 340,
		},
		{
			column: "throttle",
			label: "Throttle",
			unit: "%",
			color: "#34d399",
			defaultVisible: true,
			areaFill: true,
			yMin: 0,
			yMax: 105,
		},
		{
			column: "brake",
			label: "Brake",
			unit: "%",
			color: "#f43f5e",
			defaultVisible: true,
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
			defaultVisible: true,
			zeroLine: true,
		},
		{
			column: "speed_delta_kph",
			label: "Speed Delta (B - A)",
			unit: "km/h",
			color: "#38bdf8",
			defaultVisible: false,
			zeroLine: true,
		},
		{
			column: "lat_g",
			label: "Lateral G",
			unit: "G",
			color: "#a78bfa",
			defaultVisible: false,
			zeroLine: true,
		},
		{
			column: "long_g",
			label: "Longitudinal G",
			unit: "G",
			color: "#fb923c",
			defaultVisible: false,
			zeroLine: true,
			flagColumn: "is_braking_zone",
			flagColor: "#f43f5e",
		},
		{
			column: "gear",
			label: "Gear",
			unit: "#",
			color: "#facc15",
			defaultVisible: false,
			yMin: 1,
			yMax: 8,
		},
		{
			column: "rpm",
			label: "Engine RPM",
			unit: "rpm",
			color: "#f472b6",
			defaultVisible: false,
			yMin: 8000,
			yMax: 13500,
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
		COALESCE((dx * ddy - dy * ddx) / NULLIF(POWER(dx * dx + dy * dy, 1.5), 0), 0.0) AS signed_kappa,
		COALESCE(ABS(dx * ddy - dy * ddx) / NULLIF(POWER(dx * dx + dy * dy, 1.5), 0), 0.0) AS kappa
	FROM derivs
),
speed_raw AS (
	SELECT
		i, distance_m, x, y, signed_kappa,
		ROUND(320.0 - 235.0 * POWER(LEAST(1.0, kappa / 0.0026), 0.78) + SIN(i * 0.13) * 0.9, 2) AS speed_kph
	FROM curv
),
pedals AS (
	SELECT
		distance_m, x, y, signed_kappa, speed_kph,
		COALESCE(LEAD(speed_kph, 80) OVER (ORDER BY distance_m) - speed_kph, 0.0) AS fwd_dv,
		distance_m - COALESCE(LAG(distance_m) OVER (ORDER BY distance_m), 0.0) AS ds
	FROM speed_raw
)
SELECT
	ROUND(distance_m, 3) AS distance_m,
	ROUND(x, 2) AS x,
	ROUND(y, 2) AS y,
	signed_kappa,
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
		signed_kappa,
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
	signed_kappa,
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
		ROUND(b.speed_kph - a.speed_kph, 2) AS speed_delta_kph,
		ROUND((POWER(b.speed_kph / 3.6, 2) * b.signed_kappa * 3.5) / 9.81, 2) AS lat_g,
		ROUND(
			COALESCE(
				((LEAD(b.speed_kph, 10) OVER (ORDER BY a.distance_m) - LAG(b.speed_kph, 10) OVER (ORDER BY a.distance_m)) / 3.6)
				/ NULLIF(LEAD(b.lap_time_s, 10) OVER (ORDER BY a.distance_m) - LAG(b.lap_time_s, 10) OVER (ORDER BY a.distance_m), 0.0)
				/ 9.81,
				0.0
			),
			2
		) AS long_g,
		LAG(b.brake, 1, 0.0) OVER (ORDER BY a.distance_m) AS prev_brake
	FROM lap_a a
	ASOF JOIN lap_b b
		ON a.distance_m >= b.distance_m
),
geared AS (
	SELECT
		*,
		CASE
			WHEN speed_kph < 75.0 THEN 1
			WHEN speed_kph < 110.0 THEN 2
			WHEN speed_kph < 145.0 THEN 3
			WHEN speed_kph < 180.0 THEN 4
			WHEN speed_kph < 218.0 THEN 5
			WHEN speed_kph < 252.0 THEN 6
			WHEN speed_kph < 285.0 THEN 7
			ELSE 8
		END AS gear
	FROM aligned
)
SELECT
	distance_m,
	x,
	y,
	ROUND(speed_kph, 2) AS speed_kph,
	throttle,
	brake,
	delta_t,
	speed_delta_kph,
	lat_g,
	long_g,
	gear,
	ROUND(
		9100.0 + 3700.0 * LEAST(1.0, GREATEST(0.0,
			(speed_kph - CASE gear
				WHEN 1 THEN 40.0
				WHEN 2 THEN 75.0
				WHEN 3 THEN 110.0
				WHEN 4 THEN 145.0
				WHEN 5 THEN 180.0
				WHEN 6 THEN 218.0
				WHEN 7 THEN 252.0
				ELSE 285.0
			END) / 38.0
		)),
		0
	) AS rpm,
	CASE
		WHEN brake >= ${brakeThreshold}
			AND (brake >= prev_brake * 0.85 OR prev_brake >= ${brakeThreshold})
		THEN 1 ELSE 0
	END AS is_braking_zone
FROM geared
ORDER BY distance_m;`;
	},
	analyzeResults: (result, params) => {
		const insights: EngineeringInsight[] = [];
		const xArr = result.columnData.distance_m;
		if (!xArr || result.rowCount === 0) return insights;

		const threshold = Math.round(params.brakeThreshold ?? 65);
		const brakeClusters = findFlagClusters(
			xArr,
			result.columnData.is_braking_zone,
			result.columnData.brake,
			result.rowCount,
			140,
			120,
			"max",
		);

		const primaryBrake = brakeClusters[0];
		if (primaryBrake) {
			const minLongG = result.columnData.long_g?.[primaryBrake.peakIndex];
			const gText =
				minLongG !== undefined && Number.isFinite(Number(minLongG))
					? ` · ${Number(minLongG).toFixed(1)} G`
					: "";
			insights.push({
				id: "ms-braking-primary",
				title: "Peak Heavy Braking Zone",
				severity: "critical",
				metricBadge: `${primaryBrake.peakValue.toFixed(0)}% brake${gText}`,
				startX: primaryBrake.startX,
				endX: primaryBrake.endX,
				peakIndex: primaryBrake.peakIndex,
				issue: `Brake pressure exceeds the ${threshold}% threshold across ${primaryBrake.pointCount} samples, creating front-axle lockup risk and rapid rotor heat soak.`,
				solutions:
					"Shift brake bias 1–2% rearward, bleed peak hydraulic pressure earlier into trail braking, or open front brake duct cooling.",
			});
		} else {
			const maxBrake = findExtremeWindow(
				xArr,
				result.columnData.brake,
				result.rowCount,
				"max",
				140,
			);
			if (maxBrake) {
				insights.push({
					id: "ms-braking-peak",
					title: "Highest Braking Demand",
					severity: "info",
					metricBadge: `${maxBrake.peakValue.toFixed(1)}% brake`,
					startX: maxBrake.startX,
					endX: maxBrake.endX,
					peakIndex: maxBrake.peakIndex,
					issue: `No samples exceed the ${threshold}% brake threshold; peak deceleration still reaches ${maxBrake.peakValue.toFixed(1)}% in this braking zone.`,
					solutions:
						"Lower Brake Threshold below peak pressure to highlight marginal lockup zones or try braking 5–10 m later into the corner.",
				});
			}
		}

		const speedLoss = findExtremeWindow(
			xArr,
			result.columnData.speed_delta_kph,
			result.rowCount,
			"min",
			180,
		);
		if (speedLoss && speedLoss.peakValue < 0) {
			insights.push({
				id: "ms-speed-loss",
				title: "Largest Lap B Speed Deficit",
				severity: "warning",
				metricBadge: `${speedLoss.peakValue.toFixed(1)} km/h vs Lap A`,
				startX: speedLoss.startX,
				endX: speedLoss.endX,
				peakIndex: speedLoss.peakIndex,
				issue:
					"Lap B trails reference Lap A speed through this sector, hurting exit velocity and compounding time loss along the next straight.",
				solutions:
					"Widen corner entry to carry higher apex speed, apply throttle 10–15 m earlier, and soften front anti-roll bar to cure mid-corner understeer.",
			});
		}

		const peakLatG = findExtremeWindow(
			xArr,
			result.columnData.lat_g,
			result.rowCount,
			"maxAbs",
			160,
		);
		if (peakLatG) {
			insights.push({
				id: "ms-lat-g",
				title: "Peak Lateral Cornering Load",
				severity: "warning",
				metricBadge: `${Math.abs(peakLatG.peakValue).toFixed(2)} G lateral`,
				startX: peakLatG.startX,
				endX: peakLatG.endX,
				peakIndex: peakLatG.peakIndex,
				issue:
					"Sustained high lateral acceleration saturates outer-shoulder tire grip and accelerates thermal degradation over long stints.",
				solutions:
					"Add 0.25° negative camber on the loaded axle, balance aero ride height, and avoid aggressive outer-curb strikes.",
			});
		}

		const peakRpm = findExtremeWindow(
			xArr,
			result.columnData.rpm,
			result.rowCount,
			"max",
			180,
		);
		if (peakRpm) {
			const gear = result.columnData.gear?.[peakRpm.peakIndex];
			const gearText =
				gear !== undefined ? ` · Gear ${Math.round(Number(gear))}` : "";
			insights.push({
				id: "ms-rpm-peak",
				title: "High-RPM Straight / Rev Ceiling",
				severity: "info",
				metricBadge: `${Math.round(peakRpm.peakValue).toLocaleString()} rpm${gearText}`,
				startX: peakRpm.startX,
				endX: peakRpm.endX,
				peakIndex: peakRpm.peakIndex,
				issue:
					"Powertrain operates near peak engine speed at full throttle, risking rev-limiter clipping or energy harvesting losses.",
				solutions:
					"Lengthen top gear ratio slightly for tailwind/slipstream headroom and schedule ERS deployment earlier off the preceding corner.",
			});
		}

		return insights;
	},
};
