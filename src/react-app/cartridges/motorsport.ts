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
	collectConditionEpisodes,
	collectFlagEpisodes,
	compactFacts,
	computeAxisRangeStats,
	computeEpisodeStats,
	countAxisMatches,
	findExtremeWindow,
	findMaxSlopeWindow,
	formatMetricSuffix,
	resolveParams,
} from "./analysisHelpers";

const MOTORSPORT_CONTROLS: ControlDef[] = [
	{ id: "brakeThreshold", label: "Brake Threshold", min: 20, max: 95, step: 5, defaultValue: 65, unit: "%", format: (v) => `${v}%` },
	{ id: "smoothWindow", label: "Smoothing", min: 1, max: 25, step: 2, defaultValue: 5, unit: "pts" },
	{ id: "latGThreshold", label: "Lat-G Limit", min: 1.2, max: 2.4, step: 0.1, defaultValue: 1.8, unit: "G", format: (v) => `${v.toFixed(1)} G` },
	{ id: "speedLossCutoff", label: "Speed Loss", min: 1.0, max: 7.0, step: 0.5, defaultValue: 3.0, unit: "km/h", format: (v) => `-${v.toFixed(1)} km/h` },
];

function analyzeMotorsportSession(
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	const kpis: TelemetryKpi[] = [];
	const insights: EngineeringInsight[] = [];
	const xArr = result.columnData.distance_m;
	if (!xArr || result.rowCount === 0) return { kpis, insights };

	const { brakeThreshold: threshold, latGThreshold, speedLossCutoff } = resolveParams(MOTORSPORT_CONTROLS, params);

	const deltaStats = computeAxisRangeStats(result.columnData.delta_t, xArr, result.rowCount, rangeFilter);
	if (deltaStats) {
		const netDelta = rangeFilter ? deltaStats.last - deltaStats.first : deltaStats.last;
		kpis.push({
			id: "ms-kpi-delta",
			label: rangeFilter ? "Sector Δt" : "Lap Δt (B−A)",
			value: `${netDelta >= 0 ? "+" : ""}${netDelta.toFixed(3)} s`,
			detail: netDelta < 0 ? "Lap B faster" : netDelta > 0 ? "Lap B slower" : "Matched pace",
			tone: netDelta < -0.02 ? "positive" : netDelta > 0.02 ? "warning" : "neutral",
		});
	}

	const speedStats = computeAxisRangeStats(result.columnData.speed_kph, xArr, result.rowCount, rangeFilter);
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
		const { matched, total } = countAxisMatches(xArr, result.rowCount, (i) => Number(brakeCol[i]) >= 1, rangeFilter);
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
		const { matched, total } = countAxisMatches(xArr, result.rowCount, (i) => Number(thrCol[i]) < 20 && Number(brkCol[i]) < 20, rangeFilter);
		const pct = total > 0 ? (matched / total) * 100 : 0;
		kpis.push({
			id: "ms-kpi-coast",
			label: "Coasting Share",
			value: `${pct.toFixed(1)}%`,
			detail: `${matched.toLocaleString()} pts`,
			tone: pct > 15 ? "warning" : "neutral",
		});
	}

	const primaryBrake = collectFlagEpisodes(xArr, brakeCol, brkCol, result.rowCount, 140, 120, "max", rangeFilter)[0];
	if (primaryBrake) {
		insights.push({
			id: "ms-braking-primary",
			title: "Peak Heavy Braking Zone",
			severity: "critical",
			metricBadge: `${primaryBrake.peakValue.toFixed(0)}% brake${formatMetricSuffix(result.columnData.long_g, primaryBrake.peakIndex, (v) => `${v.toFixed(1)} G`)}`,
			startX: primaryBrake.startX,
			endX: primaryBrake.endX,
			peakIndex: primaryBrake.peakIndex,
			issue: `Brake pressure exceeds ${threshold}% across ${primaryBrake.pointCount} samples, raising front lockup and rotor heat-soak risk.`,
			solutions: "Shift brake bias 1–2% rearward, bleed peak pressure earlier into trail braking, or open front cooling ducts.",
		});
	} else {
		const maxBrake = findExtremeWindow(xArr, brkCol, result.rowCount, "max", 140, undefined, rangeFilter);
		if (maxBrake) {
			insights.push({
				id: "ms-braking-peak",
				title: "Highest Braking Demand",
				severity: "info",
				metricBadge: `${maxBrake.peakValue.toFixed(1)}% brake`,
				...maxBrake,
				issue: `No samples exceed ${threshold}%; peak deceleration reaches ${maxBrake.peakValue.toFixed(1)}% in this zone.`,
				solutions: "Lower Brake Threshold to isolate marginal lockup zones or brake 5–10 m later.",
			});
		}
	}

	const speedLoss = findExtremeWindow(xArr, result.columnData.speed_delta_kph, result.rowCount, "min", 180, undefined, rangeFilter);
	if (speedLoss && speedLoss.peakValue < 0) {
		const over = speedLoss.peakValue <= -speedLossCutoff;
		insights.push({
			id: "ms-speed-loss",
			title: over ? "Lap B Speed Deficit Alert" : "Largest Lap B Speed Deficit",
			severity: over ? "critical" : "warning",
			metricBadge: `${speedLoss.peakValue.toFixed(1)} km/h vs Lap A`,
			...speedLoss,
			issue: `Lap B trails Lap A by ${Math.abs(speedLoss.peakValue).toFixed(1)} km/h (cutoff -${speedLossCutoff.toFixed(1)} km/h), hurting exit velocity.`,
			solutions: "Widen corner entry for higher apex speed, apply throttle 10–15 m earlier, and soften front ARB.",
		});
	}

	const timeSwing = findMaxSlopeWindow(xArr, result.columnData.delta_t, result.rowCount, 120, "maxAbs", 120, rangeFilter);
	if (timeSwing && Math.abs(timeSwing.deltaY) >= 0.015) {
		const gaining = timeSwing.deltaY < 0;
		insights.push({
			id: "ms-delta-swing",
			title: gaining ? "Fastest Lap-Time Gain Sector" : "Steepest Lap-Time Loss Sector",
			severity: gaining ? "info" : "warning",
			metricBadge: `${timeSwing.deltaY >= 0 ? "+" : ""}${timeSwing.deltaY.toFixed(3)} s / ${Math.round(timeSwing.deltaX)} m`,
			...timeSwing,
			issue: gaining
				? `Lap B gains ${Math.abs(timeSwing.deltaY).toFixed(3)} s over ${Math.round(timeSwing.deltaX)} m via stronger corner-exit momentum.`
				: `Lap B drops ${timeSwing.deltaY.toFixed(3)} s over ${Math.round(timeSwing.deltaX)} m due to braking or traction pickup loss.`,
			solutions: gaining
				? "Preserve this sector's braking reference and throttle ramp rate as baseline."
				: "Compare throttle and speed_delta_kph here to isolate entry speed vs exit traction.",
		});
	}

	const peakLatG = findExtremeWindow(xArr, result.columnData.lat_g, result.rowCount, "maxAbs", 160, undefined, rangeFilter);
	if (peakLatG) {
		const mag = Math.abs(peakLatG.peakValue);
		const over = mag >= latGThreshold;
		insights.push({
			id: "ms-lat-g",
			title: over ? "High-G Cornering Saturation" : "Peak Lateral Cornering Load",
			severity: over ? "warning" : "info",
			metricBadge: `${mag.toFixed(2)} G (limit ${latGThreshold.toFixed(1)} G)`,
			...peakLatG,
			issue: over
				? `Lateral load reaches ${mag.toFixed(2)} G (≥ ${latGThreshold.toFixed(1)} G), saturating outer-shoulder tire grip.`
				: `Peak lateral load stays within ${latGThreshold.toFixed(1)} G target at ${mag.toFixed(2)} G.`,
			solutions: "Add 0.25° negative camber on the loaded axle and balance aero ride height.",
		});
	}

	if (thrCol && brkCol) {
		const longestCoast = collectConditionEpisodes(
			xArr,
			(i) => Number(thrCol[i]) < 20 && Number(brkCol[i]) < 20,
			result.columnData.speed_kph,
			result.rowCount,
			30,
			120,
			"max",
			rangeFilter,
		).sort((a, b) => b.pointCount - a.pointCount)[0];
		if (longestCoast && longestCoast.pointCount >= 15) {
			insights.push({
				id: "ms-coast-gap",
				title: "Longest Pedal-Transition Coasting Zone",
				severity: "info",
				metricBadge: `${longestCoast.pointCount} pts · ${Math.round(longestCoast.rawEndX - longestCoast.rawStartX)} m`,
				startX: longestCoast.startX,
				endX: longestCoast.endX,
				peakIndex: longestCoast.peakIndex,
				issue: `Both pedals remain below 20% across ${Math.round(longestCoast.rawEndX - longestCoast.rawStartX)} m, leaving tire grip unused.`,
				solutions: "Extend light trail braking closer to apex or apply maintenance throttle earlier.",
			});
		}
	}

	const peakRpm = findExtremeWindow(xArr, result.columnData.rpm, result.rowCount, "max", 180, undefined, rangeFilter);
	if (peakRpm) {
		insights.push({
			id: "ms-rpm-peak",
			title: "High-RPM Straight / Rev Ceiling",
			severity: "info",
			metricBadge: `${Math.round(peakRpm.peakValue).toLocaleString()} rpm${formatMetricSuffix(result.columnData.gear, peakRpm.peakIndex, (v) => `Gear ${Math.round(v)}`)}`,
			...peakRpm,
			issue: "Powertrain runs near peak rev ceiling at full throttle, risking limiter clipping.",
			solutions: "Lengthen top gear slightly for slipstream headroom and deploy ERS earlier off the preceding corner.",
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
	regime: {
		column: "track_sector",
		colors: { "Sector 1": "#38bdf8", "Sector 2": "#a855f7", "Sector 3": "#34d399" },
	},
	hud: {
		phaseColumn: "track_sector",
		alertColumn: "is_braking_zone",
		alertLabel: "BRAKE",
		gauges: [
			{ column: "speed_kph", label: "SPD", unit: "km/h", min: 60, max: 340, decimals: 0, color: "#22d3ee" },
			{ column: "rpm", label: "RPM", unit: "rpm", min: 8000, max: 13500, decimals: 0, color: "#f472b6" },
			{ column: "throttle", label: "THR", unit: "%", min: 0, max: 100, decimals: 0, color: "#34d399" },
			{ column: "delta_t", label: "Δt", unit: "s", min: -0.5, max: 0.5, decimals: 3, color: "#e2e8f0" },
		],
	},
	spatial: {
		title: "Circuit Projection (Lap B vs Lap A)",
		description: "Closed-loop 5 km track colored by metric. Red markers highlight heavy braking zones; white dot marks start/finish.",
		xColumn: "x",
		yColumn: "y",
		defaultColorColumn: "delta_t",
		closedLoop: true,
		flagColumn: "is_braking_zone",
		flagLabel: "brake pts",
		flagColor: "#f43f5e",
		colorOptions: [
			{ column: "delta_t", label: "Delta Time", unit: "s", scale: "diverging" },
			{ column: "speed_kph", label: "Speed", unit: "km/h", scale: "sequential" },
			{ column: "brake", label: "Brake Pressure", unit: "%", scale: "sequential" },
			{ column: "lat_g", label: "Lateral G", unit: "G", scale: "diverging" },
			{ column: "speed_delta_kph", label: "Speed Delta", unit: "km/h", scale: "diverging" },
		],
	},
	scatter: {
		title: "G–G Traction Friction Circle",
		xColumn: "lat_g",
		xLabel: "Lateral G",
		xUnit: "G",
		yColumn: "long_g",
		yLabel: "Longitudinal G",
		yUnit: "G",
		colorColumn: "speed_kph",
		colorScale: "sequential",
		xMin: -2.6,
		xMax: 2.6,
		yMin: -2.6,
		yMax: 2.6,
		equalAspect: true,
		referenceShapes: [
			{ kind: "circle", cx: 0, cy: 0, r: 1.0, label: "1G", color: "#475569" },
			{ kind: "circle", cx: 0, cy: 0, r: 2.0, label: "2G", color: "#38bdf8" },
			{ kind: "vline", x: 0, color: "#334155" },
			{ kind: "hline", y: 0, color: "#334155" },
		],
	},
	traces: [
		{ column: "speed_kph", label: "Speed", unit: "km/h", color: "#22d3ee", defaultVisible: true, areaFill: true, yMin: 60, yMax: 340 },
		{ column: "throttle", label: "Throttle", unit: "%", color: "#34d399", defaultVisible: true, areaFill: true, yMin: 0, yMax: 105 },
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
			threshold: { paramId: "brakeThreshold", color: "#f43f5e" },
		},
		{ column: "delta_t", label: "Delta Time (B - A)", unit: "s", color: "#cbd5e1", defaultVisible: true, zeroLine: true },
		{
			column: "speed_delta_kph",
			label: "Speed Delta (B - A)",
			unit: "km/h",
			color: "#38bdf8",
			defaultVisible: false,
			zeroLine: true,
			flagColumn: "is_speed_deficit",
			flagColor: "#f59e0b",
			threshold: { paramId: "speedLossCutoff", negate: true, color: "#f59e0b" },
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
			threshold: { paramId: "latGThreshold", mode: "symmetricZero", color: "#c084fc" },
		},
		{ column: "long_g", label: "Longitudinal G", unit: "G", color: "#fb923c", defaultVisible: false, zeroLine: true, flagColumn: "is_braking_zone", flagColor: "#f43f5e" },
		{ column: "gear", label: "Gear", unit: "#", color: "#facc15", defaultVisible: false, yMin: 1, yMax: 8 },
		{ column: "rpm", label: "Engine RPM", unit: "rpm", color: "#f472b6", defaultVisible: false, yMin: 8000, yMax: 13500 },
	],
	sqlPresets: [
		{
			id: "ms-sectors",
			label: "Sector Splits (ASOF JOIN + GROUP BY ALL)",
			badge: "SECTORS",
			sql: `SELECT
	CASE WHEN a.distance_m < 1667 THEN 'Sector 1' WHEN a.distance_m < 3333 THEN 'Sector 2' ELSE 'Sector 3' END AS sector,
	ROUND(AVG(b.speed_kph), 1) AS avg_speed_kph,
	ROUND(MAX(b.speed_kph), 1) AS top_speed_kph,
	ROUND(AVG(b.speed_kph - a.speed_kph), 2) AS avg_speed_delta,
	ROUND(MAX(b.lap_time_s - a.lap_time_s) - MIN(b.lap_time_s - a.lap_time_s), 3) AS sector_delta_s
FROM lap_a a
ASOF JOIN lap_b b ON a.distance_m >= b.distance_m
GROUP BY ALL
ORDER BY sector;`,
		},
		{
			id: "ms-top-braking",
			label: "Heaviest Braking Events (QUALIFY)",
			badge: "QUALIFY",
			sql: `SELECT
	FLOOR(distance_m / 250.0) * 250 AS zone_m,
	ROUND(distance_m, 1) AS peak_dist_m,
	speed_kph,
	brake
FROM lap_b
WHERE brake >= 65
QUALIFY ROW_NUMBER() OVER (PARTITION BY FLOOR(distance_m / 250.0) ORDER BY brake DESC) = 1
ORDER BY brake DESC;`,
		},
		{
			id: "ms-summarize",
			label: "Lap B Telemetry Profile (SUMMARIZE)",
			badge: "SUMMARIZE",
			sql: `SUMMARIZE SELECT distance_m, speed_kph, throttle, brake, lap_time_s FROM lap_b;`,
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
coords AS (SELECT i, r * COS(t) AS xr, r * SIN(t) AS yr FROM raw_pts),
segs AS (
	SELECT i, xr, yr, SQRT(POWER(xr - COALESCE(LAG(xr) OVER (ORDER BY i), xr), 2) + POWER(yr - COALESCE(LAG(yr) OVER (ORDER BY i), yr), 2)) AS dl
	FROM coords
),
scaled AS (
	SELECT i, xr * (5000.0 / SUM(dl) OVER ()) AS x, yr * (5000.0 / SUM(dl) OVER ()) AS y, SUM(dl) OVER (ORDER BY i) * (5000.0 / SUM(dl) OVER ()) AS distance_m
	FROM segs
),
derivs AS (
	SELECT i, distance_m, x, y,
		(LEAD(x, 30) OVER (ORDER BY i) - LAG(x, 30) OVER (ORDER BY i)) AS dx,
		(LEAD(y, 30) OVER (ORDER BY i) - LAG(y, 30) OVER (ORDER BY i)) AS dy,
		(LEAD(x, 30) OVER (ORDER BY i) - 2.0 * x + LAG(x, 30) OVER (ORDER BY i)) AS ddx,
		(LEAD(y, 30) OVER (ORDER BY i) - 2.0 * y + LAG(y, 30) OVER (ORDER BY i)) AS ddy
	FROM scaled
),
curv AS (
	SELECT i, distance_m, x, y,
		COALESCE((dx * ddy - dy * ddx) / NULLIF(POWER(dx * dx + dy * dy, 1.5), 0), 0.0) AS signed_kappa,
		COALESCE(ABS(dx * ddy - dy * ddx) / NULLIF(POWER(dx * dx + dy * dy, 1.5), 0), 0.0) AS kappa
	FROM derivs
),
speed_raw AS (
	SELECT i, distance_m, x, y, signed_kappa,
		ROUND(320.0 - 235.0 * POWER(LEAST(1.0, kappa / 0.0026), 0.78) + SIN(i * 0.13) * 0.9, 2) AS speed_kph
	FROM curv
),
pedals AS (
	SELECT distance_m, x, y, signed_kappa, speed_kph,
		COALESCE(LEAD(speed_kph, 80) OVER (ORDER BY distance_m) - speed_kph, 0.0) AS fwd_dv,
		distance_m - COALESCE(LAG(distance_m) OVER (ORDER BY distance_m), 0.0) AS ds
	FROM speed_raw
)
SELECT
	ROUND(distance_m, 3) AS distance_m, ROUND(x, 2) AS x, ROUND(y, 2) AS y, signed_kappa, speed_kph,
	ROUND(100.0 * LEAST(1.0, GREATEST(0.0, CASE WHEN fwd_dv < -10.0 THEN 0.0 ELSE 0.96 - GREATEST(0.0, -fwd_dv) * 0.05 END)), 1) AS throttle,
	ROUND(100.0 * LEAST(1.0, GREATEST(0.0, CASE WHEN fwd_dv < -10.0 THEN (-fwd_dv - 8.0) / 52.0 ELSE 0.0 END)), 1) AS brake,
	ROUND(SUM(ds / GREATEST(15.0, speed_kph / 3.6)) OVER (ORDER BY distance_m), 4) AS lap_time_s
FROM pedals;

CREATE OR REPLACE TABLE lap_b AS
WITH shifted AS (
	SELECT
		ROUND(distance_m + 0.23, 3) AS distance_m, x, y, signed_kappa,
		ROUND(speed_kph + 7.5 * SIN(distance_m * 0.0022 - 0.5) + CASE WHEN brake > 35.0 THEN 6.5 ELSE 0.2 END, 2) AS speed_kph,
		throttle,
		ROUND(LEAST(100.0, GREATEST(0.0, COALESCE(LEAD(brake, 10) OVER (ORDER BY distance_m), brake) * 1.05)), 1) AS brake
	FROM lap_a
	WHERE ROWID % 17 != 0
),
deltas AS (SELECT *, distance_m - COALESCE(LAG(distance_m) OVER (ORDER BY distance_m), 0.0) AS ds FROM shifted)
SELECT distance_m, x, y, signed_kappa, speed_kph, throttle, brake,
	ROUND(SUM(ds / GREATEST(15.0, speed_kph / 3.6)) OVER (ORDER BY distance_m), 4) AS lap_time_s
FROM deltas;
`.trim(),
	buildQuery: (params) => {
		const { brakeThreshold, smoothWindow, latGThreshold, speedLossCutoff } = resolveParams(MOTORSPORT_CONTROLS, params);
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
	SELECT *,
		CASE
			WHEN speed_kph < 75.0 THEN 1 WHEN speed_kph < 110.0 THEN 2 WHEN speed_kph < 145.0 THEN 3
			WHEN speed_kph < 180.0 THEN 4 WHEN speed_kph < 218.0 THEN 5 WHEN speed_kph < 252.0 THEN 6
			WHEN speed_kph < 285.0 THEN 7 ELSE 8
		END AS gear
	FROM aligned
)
SELECT
	distance_m, x, y, ROUND(speed_kph, 2) AS speed_kph, throttle, brake, lap_time_s, delta_t, speed_delta_kph, lat_g, long_g, gear,
	ROUND(9100.0 + 3700.0 * LEAST(1.0, GREATEST(0.0, (speed_kph - CASE gear
		WHEN 1 THEN 40.0 WHEN 2 THEN 75.0 WHEN 3 THEN 110.0 WHEN 4 THEN 145.0
		WHEN 5 THEN 180.0 WHEN 6 THEN 218.0 WHEN 7 THEN 252.0 ELSE 285.0
	END) / 38.0)), 0) AS rpm,
	CASE WHEN distance_m < 1667.0 THEN 'Sector 1' WHEN distance_m < 3333.0 THEN 'Sector 2' ELSE 'Sector 3' END AS track_sector,
	CASE WHEN brake >= ${brakeThreshold} AND (brake >= prev_brake * 0.85 OR prev_brake >= ${brakeThreshold}) THEN 1 ELSE 0 END AS is_braking_zone,
	CASE WHEN ABS(lat_g) >= ${latGThreshold.toFixed(1)} THEN 1 ELSE 0 END AS is_high_lat_g,
	CASE WHEN speed_delta_kph <= -${speedLossCutoff.toFixed(1)} THEN 1 ELSE 0 END AS is_speed_deficit
FROM geared
ORDER BY distance_m;`;
	},
	analyzeSession: analyzeMotorsportSession,
	analyzeAlerts: (result, params, rangeFilter) => {
		const { brakeThreshold, smoothWindow } = resolveParams(MOTORSPORT_CONTROLS, params);
		const xArr = result.columnData.distance_m;
		const brakeArr = result.columnData.brake;
		const peakCutoff = Math.max(brakeThreshold + 15, 88);

		const defs: Record<string, AlertCategoryDef> = {
			"heavy-trail-brake": { label: "Heavy Trail-Braking Stop", description: `Brake ≥ ${peakCutoff}% overlapping lateral load ≥ 1.0 G near lockup.`, severity: "critical" },
			"time-loss-brake": { label: "Speed-Deficit Braking Zone", description: `Braking above ${brakeThreshold}% where Lap B trails Lap A velocity.`, severity: "warning" },
			"straight-threshold": { label: "Straight Threshold Stab", description: `Peak braking ≥ ${peakCutoff}% with low lateral load (< 1.0 G).`, severity: "warning" },
			"corner-entry-modulation": { label: "Corner-Entry Modulation", description: `Controlled braking above ${brakeThreshold}% below lockup threshold.`, severity: "info" },
			"braking-zone-flag": { label: "Flagged Braking Point", description: `Samples with is_braking_zone = 1 above ${brakeThreshold}%.`, severity: "warning" },
		};
		const order = ["heavy-trail-brake", "time-loss-brake", "straight-threshold", "corner-entry-modulation", "braking-zone-flag"];
		const episodes = collectFlagEpisodes(xArr, result.columnData.is_braking_zone, brakeArr, result.rowCount, 40, 120, "max", rangeFilter);

		const alerts = episodes.map((ep, idx) => {
			const bS = computeEpisodeStats(brakeArr, ep.indices);
			const spdS = computeEpisodeStats(result.columnData.speed_kph, ep.indices);
			const latS = computeEpisodeStats(result.columnData.lat_g, ep.indices);
			const longS = computeEpisodeStats(result.columnData.long_g, ep.indices);
			const dSpdS = computeEpisodeStats(result.columnData.speed_delta_kph, ep.indices);
			const maxB = bS?.max ?? null;
			const maxLat = latS ? Math.max(Math.abs(latS.min), Math.abs(latS.max)) : null;
			const avgDelta = dSpdS?.avg ?? null;
			const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, "m");

			let categoryId = "braking-zone-flag";
			let severity: InsightSeverity = "warning";
			let title = `Braking Zone #${idx + 1}`;
			let cause = `Brake pressure exceeded ${brakeThreshold}% across this sector.`;
			let recommendation = "Compare entry speed and brake release slope against Lap A.";

			if (maxB !== null && maxB >= peakCutoff && maxLat !== null && maxLat >= 1.0) {
				categoryId = "heavy-trail-brake";
				severity = "critical";
				title = `Heavy Trail-Braking Zone (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Peak ${maxB.toFixed(0)}% hydraulic pressure overlapped ${maxLat.toFixed(2)} G cornering load.`;
				recommendation = "Move brake bias 1–2% rearward and bleed pressure earlier into turn-in.";
			} else if (avgDelta !== null && avgDelta < -1.0) {
				categoryId = "time-loss-brake";
				severity = "warning";
				title = `Speed-Deficit Braking (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Lap B averaged ${avgDelta.toFixed(1)} km/h slower than Lap A across this braking zone.`;
				recommendation = "Delay initial brake application 5–10 m and release cleanly toward apex.";
			} else if (maxB !== null && maxB >= peakCutoff) {
				categoryId = "straight-threshold";
				severity = "warning";
				title = `Straight Threshold Braking (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Straight-line stop reached ${maxB.toFixed(0)}% brake pressure, concentrating rotor thermal load.`;
				recommendation = "Verify front duct cooling and smooth initial hydraulic spike.";
			} else if (maxB !== null) {
				categoryId = "corner-entry-modulation";
				severity = "info";
				title = `Corner-Entry Braking (${Math.round(ep.rawStartX).toLocaleString()} m)`;
				cause = `Modulated entry braking peaked at ${maxB.toFixed(0)}% to settle front pitch.`;
				recommendation = "Maintain progressive release into mid-corner throttle pickup.";
			}

			return buildEpisodeAlert(ep, defs, {
				id: `ms-alert-${idx}`,
				categoryId,
				title,
				severity,
				metricBadge: maxB !== null ? `${maxB.toFixed(0)}% brake` : `${ep.pointCount} pts`,
				thresholdLabel: `brake >= ${brakeThreshold}% (${smoothWindow}-pt smooth)`,
				telemetryFacts: compactFacts([
					["Samples", ep.pointCount.toLocaleString()],
					["Sector", rangeText],
					["Peak Brake", maxB !== null ? `${maxB.toFixed(0)}%` : null],
					["Speed", spdS ? `${Math.round(spdS.first)} → ${Math.round(spdS.min)} km/h` : null],
					["Peak Lat-G", maxLat !== null ? `${maxLat.toFixed(2)} G` : null],
					["Peak Long-G", longS ? `${longS.min.toFixed(2)} G` : null],
					["Avg ΔSpeed", avgDelta !== null ? `${avgDelta >= 0 ? "+" : ""}${avgDelta.toFixed(1)} km/h` : null],
				]),
				explanation: `${ep.pointCount.toLocaleString()} samples across ${rangeText} triggered is_braking_zone >= ${brakeThreshold}%.`,
				cause,
				recommendation,
			});
		});

		return assembleAlertReport("Motorsport Braking Alerts", `Flagged when brake >= ${brakeThreshold}% (${smoothWindow}-pt rolling window)`, defs, order, alerts);
	},
};
