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
	collectConditionEpisodes,
	collectFlagEpisodes,
	computeAxisRangeStats,
	computeEpisodeStats,
	countAxisMatches,
	findExtremeWindow,
	findFlagClusters,
	findMaxSlopeWindow,
	formatAxisRange,
	formatMetricSuffix,
	resolveParams,
} from "./analysisHelpers";

const MOTORSPORT_CONTROLS: ControlDef[] = [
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
	{
		id: "latGThreshold",
		label: "Lat-G Limit",
		min: 1.2,
		max: 2.4,
		step: 0.1,
		defaultValue: 1.8,
		unit: "G",
		format: (v) => `${v.toFixed(1)} G`,
	},
	{
		id: "speedLossCutoff",
		label: "Speed Loss",
		min: 1.0,
		max: 7.0,
		step: 0.5,
		defaultValue: 3.0,
		unit: "km/h",
		format: (v) => `-${v.toFixed(1)} km/h`,
	},
];

function analyzeMotorsportSession(
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	const insights: EngineeringInsight[] = [];
	const kpis: TelemetryKpi[] = [];
	const xArr = result.columnData.distance_m;
	if (!xArr || result.rowCount === 0) return { kpis, insights };

	const {
		brakeThreshold: threshold,
		latGThreshold,
		speedLossCutoff,
	} = resolveParams(MOTORSPORT_CONTROLS, params);

	// KPI Strip
	const deltaStats = computeAxisRangeStats(
		result.columnData.delta_t,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	if (deltaStats) {
		const netDelta = rangeFilter
			? deltaStats.last - deltaStats.first
			: deltaStats.last;
		kpis.push({
			id: "ms-kpi-delta",
			label: rangeFilter ? "Sector Δt" : "Lap Δt (B−A)",
			value: `${netDelta >= 0 ? "+" : ""}${netDelta.toFixed(3)} s`,
			detail:
				netDelta < 0
					? "Lap B faster"
					: netDelta > 0
						? "Lap B slower"
						: "Matched pace",
			tone: netDelta < -0.02 ? "positive" : netDelta > 0.02 ? "warning" : "neutral",
		});
	}

	const speedStats = computeAxisRangeStats(
		result.columnData.speed_kph,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	if (speedStats) {
		kpis.push({
			id: "ms-kpi-speed",
			label: "Speed Range",
			value: `${Math.round(speedStats.min)}–${Math.round(speedStats.max)} km/h`,
			detail: `Avg ${Math.round(speedStats.avg)} km/h`,
			tone: "neutral",
		});
	}

	const brakeCol = result.columnData.is_braking_zone;
	if (brakeCol) {
		const { matched, total } = countAxisMatches(
			xArr,
			result.rowCount,
			(i) => Number(brakeCol[i]) >= 1,
			rangeFilter,
		);
		const pct = total > 0 ? (matched / total) * 100 : 0;
		kpis.push({
			id: "ms-kpi-braking",
			label: `Brake ≥ ${threshold}%`,
			value: `${pct.toFixed(1)}%`,
			detail: `${matched.toLocaleString()} pts`,
			tone: pct > 10 ? "warning" : "neutral",
		});
	}

	const thrCol = result.columnData.throttle;
	const brkCol = result.columnData.brake;
	if (thrCol && brkCol) {
		const { matched, total } = countAxisMatches(
			xArr,
			result.rowCount,
			(i) => Number(thrCol[i]) < 20 && Number(brkCol[i]) < 20,
			rangeFilter,
		);
		const pct = total > 0 ? (matched / total) * 100 : 0;
		kpis.push({
			id: "ms-kpi-coast",
			label: "Coasting Share",
			value: `${pct.toFixed(1)}%`,
			detail: `${matched.toLocaleString()} pts`,
			tone: pct > 15 ? "warning" : "neutral",
		});
	}

	// Engineering POIs (slice-aware)
	const brakeClusters = findFlagClusters(
		xArr,
		result.columnData.is_braking_zone,
		result.columnData.brake,
		result.rowCount,
		140,
		120,
		"max",
		rangeFilter,
	);

	const primaryBrake = brakeClusters[0];
	if (primaryBrake) {
		const gText = formatMetricSuffix(
			result.columnData.long_g,
			primaryBrake.peakIndex,
			(v) => `${v.toFixed(1)} G`,
		);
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
			undefined,
			rangeFilter,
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
		undefined,
		rangeFilter,
	);
	if (speedLoss && speedLoss.peakValue < 0) {
		const isOverLimit = speedLoss.peakValue <= -speedLossCutoff;
		insights.push({
			id: "ms-speed-loss",
			title: isOverLimit
				? "Lap B Speed Deficit Alert"
				: "Largest Lap B Speed Deficit",
			severity: isOverLimit ? "critical" : "warning",
			metricBadge: `${speedLoss.peakValue.toFixed(1)} km/h vs Lap A`,
			startX: speedLoss.startX,
			endX: speedLoss.endX,
			peakIndex: speedLoss.peakIndex,
			issue: `Lap B trails reference Lap A speed by ${Math.abs(speedLoss.peakValue).toFixed(1)} km/h (cutoff -${speedLossCutoff.toFixed(1)} km/h), hurting exit velocity along the next straight.`,
			solutions:
				"Widen corner entry to carry higher apex speed, apply throttle 10–15 m earlier, and soften front anti-roll bar to cure mid-corner understeer.",
		});
	}

	const timeSwing = findMaxSlopeWindow(
		xArr,
		result.columnData.delta_t,
		result.rowCount,
		120,
		"maxAbs",
		120,
		rangeFilter,
	);
	if (timeSwing && Math.abs(timeSwing.deltaY) >= 0.015) {
		const gaining = timeSwing.deltaY < 0;
		insights.push({
			id: "ms-delta-swing",
			title: gaining ? "Fastest Lap-Time Gain Sector" : "Steepest Lap-Time Loss Sector",
			severity: gaining ? "info" : "warning",
			metricBadge: `${timeSwing.deltaY >= 0 ? "+" : ""}${timeSwing.deltaY.toFixed(3)} s / ${Math.round(timeSwing.deltaX)} m`,
			startX: timeSwing.startX,
			endX: timeSwing.endX,
			peakIndex: timeSwing.peakIndex,
			issue: gaining
				? `Lap B gains ${Math.abs(timeSwing.deltaY).toFixed(3)} s on Lap A over ${Math.round(timeSwing.deltaX)} m through superior corner-exit momentum.`
				: `Lap B drops ${timeSwing.deltaY.toFixed(3)} s against Lap A over just ${Math.round(timeSwing.deltaX)} m, indicating suboptimal braking or traction pickup.`,
			solutions: gaining
				? "Preserve this sector's braking reference and throttle ramp rate as your baseline across repeated laps."
				: "Overlay throttle and speed_delta_kph here to pinpoint whether entry speed or exit traction drives the delta.",
		});
	}

	const peakLatG = findExtremeWindow(
		xArr,
		result.columnData.lat_g,
		result.rowCount,
		"maxAbs",
		160,
		undefined,
		rangeFilter,
	);
	if (peakLatG) {
		const mag = Math.abs(peakLatG.peakValue);
		const exceedsLat = mag >= latGThreshold;
		insights.push({
			id: "ms-lat-g",
			title: exceedsLat ? "High-G Cornering Saturation" : "Peak Lateral Cornering Load",
			severity: exceedsLat ? "warning" : "info",
			metricBadge: `${mag.toFixed(2)} G (limit ${latGThreshold.toFixed(1)} G)`,
			startX: peakLatG.startX,
			endX: peakLatG.endX,
			peakIndex: peakLatG.peakIndex,
			issue: exceedsLat
				? `Lateral cornering acceleration reaches ${mag.toFixed(2)} G (≥ ${latGThreshold.toFixed(1)} G limit), saturating outer-shoulder tire grip.`
				: `Peak lateral load stays within the ${latGThreshold.toFixed(1)} G target at ${mag.toFixed(2)} G.`,
			solutions:
				"Add 0.25° negative camber on the loaded axle, balance aero ride height, and avoid aggressive outer-curb strikes.",
		});
	}

	if (thrCol && brkCol) {
		const coastEpisodes = collectConditionEpisodes(
			xArr,
			(i) => Number(thrCol[i]) < 20 && Number(brkCol[i]) < 20,
			result.columnData.speed_kph,
			result.rowCount,
			30,
			120,
			"max",
			rangeFilter,
		).sort((a, b) => b.pointCount - a.pointCount);
		const longestCoast = coastEpisodes[0];
		if (longestCoast && longestCoast.pointCount >= 15) {
			insights.push({
				id: "ms-coast-gap",
				title: "Longest Pedal-Transition Coasting Zone",
				severity: "info",
				metricBadge: `${longestCoast.pointCount} pts · ${Math.round(longestCoast.rawEndX - longestCoast.rawStartX)} m`,
				startX: longestCoast.startX,
				endX: longestCoast.endX,
				peakIndex: longestCoast.peakIndex,
				issue: `Both throttle and brake remain below 20% across ${Math.round(longestCoast.rawEndX - longestCoast.rawStartX)} m, leaving longitudinal tire grip unused before apex.`,
				solutions:
					"Extend light trail braking closer to the apex or pick up maintenance throttle earlier to stabilize rear-axle balance.",
			});
		}
	}

	const peakRpm = findExtremeWindow(
		xArr,
		result.columnData.rpm,
		result.rowCount,
		"max",
		180,
		undefined,
		rangeFilter,
	);
	if (peakRpm) {
		const gearText = formatMetricSuffix(
			result.columnData.gear,
			peakRpm.peakIndex,
			(v) => `Gear ${Math.round(v)}`,
		);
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

	return { kpis, insights };
}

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
	playbackTimeColumn: "lap_time_s",
	controls: MOTORSPORT_CONTROLS,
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
			flagColumn: "is_speed_deficit",
			flagColor: "#f59e0b",
		},
		{
			column: "lat_g",
			label: "Lateral G",
			unit: "G",
			color: "#a78bfa",
			defaultVisible: false,
			zeroLine: true,
			flagColumn: "is_high_lat_g",
			flagColor: "#c084fc",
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
		const {
			brakeThreshold,
			smoothWindow,
			latGThreshold,
			speedLossCutoff,
		} = resolveParams(MOTORSPORT_CONTROLS, params);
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
		ROUND(COALESCE(b.lap_time_s, a.lap_time_s), 3) AS lap_time_s,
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
	lap_time_s,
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
	END AS is_braking_zone,
	CASE WHEN ABS(lat_g) >= ${latGThreshold.toFixed(1)} THEN 1 ELSE 0 END AS is_high_lat_g,
	CASE WHEN speed_delta_kph <= -${speedLossCutoff.toFixed(1)} THEN 1 ELSE 0 END AS is_speed_deficit
FROM geared
ORDER BY distance_m;`;
	},
	analyzeResults: (result, params) =>
		analyzeMotorsportSession(result, params).insights,
	analyzeSession: (result, params, rangeFilter) =>
		analyzeMotorsportSession(result, params, rangeFilter),
	analyzeAlerts: (result, params, rangeFilter) => {
		const { brakeThreshold, smoothWindow } = resolveParams(
			MOTORSPORT_CONTROLS,
			params,
		);
		const xArr = result.columnData.distance_m;
		const flagArr = result.columnData.is_braking_zone;
		const brakeArr = result.columnData.brake;
		const peakBrakeCutoff = Math.max(brakeThreshold + 15, 88);

		const categoryDefs: Record<string, AlertCategoryDef> = {
			"heavy-trail-brake": {
				label: "Heavy Trail-Braking Stop",
				description: `Peak brake pressure ≥ ${peakBrakeCutoff}% overlapping high lateral load (≥ 1.0 G), pushing combined front-axle grip near lockup.`,
				severity: "critical",
			},
			"time-loss-brake": {
				label: "Speed-Deficit Braking Zone",
				description: `Braking zone above ${brakeThreshold}% where Lap B trails Lap A velocity, costing straight or apex time.`,
				severity: "warning",
			},
			"straight-threshold": {
				label: "Straight Threshold Stab",
				description: `High hydraulic braking peak (≥ ${peakBrakeCutoff}%) with low lateral load (< 1.0 G), concentrating longitudinal deceleration and rotor heat.`,
				severity: "warning",
			},
			"corner-entry-modulation": {
				label: "Corner-Entry Modulation",
				description: `Controlled braking above ${brakeThreshold}% below peak lockup pressure to scrub entry speed or pitch the front axle.`,
				severity: "info",
			},
			"braking-zone-flag": {
				label: "Flagged Braking Point",
				description: `Samples flagged with is_braking_zone = 1 above the ${brakeThreshold}% brake threshold.`,
				severity: "warning",
			},
		};
		const categoryOrder = [
			"heavy-trail-brake",
			"time-loss-brake",
			"straight-threshold",
			"corner-entry-modulation",
			"braking-zone-flag",
		];

		const episodes = collectFlagEpisodes(
			xArr,
			flagArr,
			brakeArr,
			result.rowCount,
			40,
			120,
			"max",
			rangeFilter,
		);

		const alerts: TelemetryAlert[] = episodes.map((ep, idx) => {
			const brakeStats = computeEpisodeStats(brakeArr, ep.indices);
			const speedStats = computeEpisodeStats(
				result.columnData.speed_kph,
				ep.indices,
			);
			const latGStats = computeEpisodeStats(result.columnData.lat_g, ep.indices);
			const longGStats = computeEpisodeStats(
				result.columnData.long_g,
				ep.indices,
			);
			const spdDeltaStats = computeEpisodeStats(
				result.columnData.speed_delta_kph,
				ep.indices,
			);

			const maxBrake = brakeStats?.max ?? null;
			const maxAbsLatG = latGStats
				? Math.max(Math.abs(latGStats.min), Math.abs(latGStats.max))
				: null;
			const avgSpdDelta = spdDeltaStats?.avg ?? null;
			const speedDrop =
				speedStats && speedStats.count >= 2
					? speedStats.first - speedStats.min
					: null;
			const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, "m");

			let categoryId = "braking-zone-flag";
			let severity: InsightSeverity = "warning";
			let title = `Braking Zone #${idx + 1}`;
			let cause = `Brake pressure met or exceeded ${brakeThreshold}% across this track sector.`;
			let recommendation =
				"Compare entry speed and brake release slope against Lap A to optimize corner exit velocity.";

			if (
				maxBrake !== null &&
				maxBrake >= peakBrakeCutoff &&
				maxAbsLatG !== null &&
				maxAbsLatG >= 1.0
			) {
				categoryId = "heavy-trail-brake";
				severity = "critical";
				title = `Heavy Trail-Braking Zone (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Full hydraulic pressure (${maxBrake.toFixed(0)}%) coincides with ${maxAbsLatG.toFixed(2)} G lateral cornering load${speedDrop !== null && speedDrop > 5 ? `, scrubbing ${speedDrop.toFixed(0)} km/h into the apex` : ""}.`;
				recommendation =
					"Shift brake bias 1–2% rearward, bleed peak hydraulic pressure cleanly as steering angle builds, and monitor front-rotor temperatures.";
			} else if (avgSpdDelta !== null && avgSpdDelta < -1.0) {
				categoryId = "time-loss-brake";
				severity = "warning";
				title = `Speed-Loss Braking Zone (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Lap B averages ${avgSpdDelta.toFixed(1)} km/h slower than Lap A while braking above ${brakeThreshold}%, shedding momentum earlier than reference.`;
				recommendation =
					"Delay initial brake application by 5–10 m, release pressure earlier toward the apex, and get back to throttle sooner.";
			} else if (maxBrake !== null && maxBrake >= peakBrakeCutoff) {
				categoryId = "straight-threshold";
				severity = "warning";
				title = `Straight-Line Threshold Stab (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Sharp hydraulic peak (${maxBrake.toFixed(0)}%) in low-lateral-G alignment${maxAbsLatG !== null ? ` (${maxAbsLatG.toFixed(2)} G lat)` : ""} maximizes longitudinal weight transfer${longGStats ? ` (${longGStats.min.toFixed(1)} G decel)` : ""}.`;
				recommendation =
					"Ensure straight-line brake application reaches peak pressure rapidly without triggering front lockup, then modulate cleanly off the pedal.";
			} else if (maxBrake !== null) {
				categoryId = "corner-entry-modulation";
				severity = "info";
				title = `Corner-Entry Brake Scrub (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Moderate brake pressure (peak ${maxBrake.toFixed(0)}%) exceeds the ${brakeThreshold}% marker briefly to settle front aero pitch or trim entry speed.`;
				recommendation =
					"Test carrying higher minimum apex speed with a lighter lift or shorter brake dab if rear stability allows.";
			}

			const facts: Array<{ label: string; value: string }> = [
				{ label: "Brake Pts", value: ep.pointCount.toLocaleString() },
				{ label: "Sector", value: rangeText },
			];
			if (maxBrake !== null) {
				facts.push({ label: "Peak Brake", value: `${maxBrake.toFixed(0)}%` });
			}
			if (speedStats) {
				facts.push({
					label: "Speed",
					value:
						speedStats.first - speedStats.min >= 3
							? `${speedStats.first.toFixed(0)} → ${speedStats.min.toFixed(0)} km/h`
							: `${speedStats.avg.toFixed(0)} km/h`,
				});
			}
			if (maxAbsLatG !== null) {
				facts.push({ label: "Peak Lat", value: `${maxAbsLatG.toFixed(2)} G` });
			}
			if (avgSpdDelta !== null) {
				facts.push({
					label: "Lap B Δ",
					value: `${avgSpdDelta >= 0 ? "+" : ""}${avgSpdDelta.toFixed(1)} km/h`,
				});
			}

			const explanation =
				maxBrake !== null
					? `${ep.pointCount.toLocaleString()} samples across ${rangeText} held sustained braking ≥ ${brakeThreshold}%, peaking at ${maxBrake.toFixed(1)}% hydraulic pressure.`
					: `${ep.pointCount.toLocaleString()} samples across ${rangeText} triggered the braking-zone flag (is_braking_zone = 1).`;

			return {
				id: `ms-alert-${idx}`,
				categoryId,
				categoryLabel: categoryDefs[categoryId].label,
				title,
				severity,
				pointCount: ep.pointCount,
				startX: ep.rawStartX,
				endX: ep.rawEndX,
				focusStartX: ep.startX,
				focusEndX: ep.endX,
				peakIndex: ep.peakIndex,
				metricBadge:
					maxBrake !== null
						? `${maxBrake.toFixed(0)}% brake${longGStats ? ` · ${longGStats.min.toFixed(1)} G` : ""}`
						: `${ep.pointCount} pts`,
				thresholdLabel: `Threshold: brake >= ${brakeThreshold}%`,
				telemetryFacts: facts,
				explanation,
				cause,
				recommendation,
			};
		});

		return assembleAlertReport(
			"Heavy Braking Alerts",
			`Flagged for sustained braking samples where brake >= ${brakeThreshold}% (speed smoothed over ${smoothWindow} pts)`,
			categoryDefs,
			categoryOrder,
			alerts,
		);
	},
};
