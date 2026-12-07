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
	findExtremeWindow,
	findMaxSlopeWindow,
	formatMetricSuffix,
	resolveParams,
} from "./analysisHelpers";

const EV_CONTROLS: ControlDef[] = [
	{ id: "bucketSeconds", label: "Downsample", min: 1, max: 30, step: 1, defaultValue: 5, unit: "s" },
	{ id: "tempAlertC", label: "Temp Alert", min: 32, max: 50, step: 1, defaultValue: 42, unit: "°C" },
	{ id: "packCapacityKwh", label: "Pack Size", min: 50, max: 100, step: 5, defaultValue: 75, unit: "kWh" },
	{ id: "powerLimitKw", label: "Power Limit", min: 40, max: 85, step: 5, defaultValue: 65, unit: "kW", format: (v) => `±${v} kW` },
];

function analyzeEvSession(
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	const kpis: TelemetryKpi[] = [];
	const insights: EngineeringInsight[] = [];
	const xArr = result.columnData.bucket_s;
	if (!xArr || result.rowCount === 0) return { kpis, insights };

	const { tempAlertC, packCapacityKwh, powerLimitKw } = resolveParams(EV_CONTROLS, params);

	const netS = computeAxisRangeStats(result.columnData.net_energy_kwh, xArr, result.rowCount, rangeFilter);
	const regenS = computeAxisRangeStats(result.columnData.regen_kwh, xArr, result.rowCount, rangeFilter);
	const netKwh = netS ? (rangeFilter ? netS.last - netS.first : netS.last) : null;
	const regenKwh = regenS ? (rangeFilter ? regenS.last - regenS.first : regenS.last) : null;

	if (netKwh !== null) {
		kpis.push({
			id: "ev-kpi-net",
			label: rangeFilter ? "Slice Net Energy" : "Net Energy",
			value: `${netKwh >= 0 ? "+" : ""}${netKwh.toFixed(2)} kWh`,
			detail: netKwh < 0 ? "Net regenerative descent" : "Net battery draw",
			tone: netKwh < 0 ? "positive" : "neutral",
		});
	}

	if (regenKwh !== null) {
		const gross = netKwh !== null ? Math.max(netKwh + regenKwh, 0) : 0;
		kpis.push({
			id: "ev-kpi-regen",
			label: "Regen Recovered",
			value: `${regenKwh.toFixed(2)} kWh`,
			detail: gross > 0.05 ? `${((regenKwh / gross) * 100).toFixed(1)}% of gross draw` : "Descent recovery",
			tone: regenKwh > 0.5 ? "positive" : "neutral",
		});
	}

	const effS = computeAxisRangeStats(result.columnData.efficiency_wh_km, xArr, result.rowCount, rangeFilter);
	if (effS) {
		kpis.push({
			id: "ev-kpi-eff",
			label: "Avg Energy Rate",
			value: `${Math.round(effS.avg).toLocaleString()} Wh/km`,
			detail: `Range ${Math.round(effS.min)}–${Math.round(effS.max)} Wh/km`,
			tone: effS.avg > 280 ? "warning" : "neutral",
		});
	}

	const socS = computeAxisRangeStats(result.columnData.soc_pct, xArr, result.rowCount, rangeFilter);
	if (socS) {
		const dSoc = socS.last - socS.first;
		kpis.push({
			id: "ev-kpi-soc",
			label: `SoC (${packCapacityKwh} kWh)`,
			value: `${socS.first.toFixed(1)}→${socS.last.toFixed(1)}%`,
			detail: `${dSoc >= 0 ? "+" : ""}${dSoc.toFixed(1)}% Δ`,
			tone: socS.min < 15 ? "critical" : dSoc > 0 ? "positive" : "neutral",
		});
	}

	const thermalClusters = collectFlagEpisodes(xArr, result.columnData.is_thermal_alert, result.columnData.cell_temp_c, result.rowCount, 150, 140, "max", rangeFilter);
	if (thermalClusters.length > 0) {
		thermalClusters.slice(0, 2).forEach((c, idx) => {
			insights.push({
				id: `ev-thermal-${idx}`,
				title: idx === 0 ? "Primary Cell Thermal Hotspot" : "Secondary Thermal Excursion",
				severity: idx === 0 ? "critical" : "warning",
				metricBadge: `${c.peakValue.toFixed(1)} °C (alert ${tempAlertC} °C)`,
				startX: c.startX,
				endX: c.endX,
				peakIndex: c.peakIndex,
				issue: `Sustained climb current drives cell temp +${(c.peakValue - tempAlertC).toFixed(1)} °C above ${tempAlertC} °C.`,
				solutions: "Pre-cool battery loop before steep grades, ramp pump/fan to 100%, and taper discharge power above 40 °C.",
			});
		});
	} else {
		const maxTemp = findExtremeWindow(xArr, result.columnData.cell_temp_c, result.rowCount, "max", 160, undefined, rangeFilter);
		if (maxTemp) {
			insights.push({
				id: "ev-temp-peak",
				title: "Peak Pack Temperature Zone",
				severity: "info",
				metricBadge: `${maxTemp.peakValue.toFixed(1)} °C peak`,
				...maxTemp,
				issue: `Peak cell temperature remains below ${tempAlertC} °C after uphill discharge.`,
				solutions: "Lower Temp Alert to isolate warming clusters earlier or increase chiller duty before climbs.",
			});
		}
	}

	const ramp = findMaxSlopeWindow(xArr, result.columnData.cell_temp_c, result.rowCount, 120, "max", 120, rangeFilter);
	if (ramp && ramp.deltaY > 0.5) {
		const cPerMin = ramp.slopePerX * 60;
		insights.push({
			id: "ev-thermal-ramp",
			title: "Fastest Thermal Ramp Rate",
			severity: cPerMin >= 1.2 ? "warning" : "info",
			metricBadge: `+${cPerMin.toFixed(2)} °C/min (+${ramp.deltaY.toFixed(1)} °C)`,
			...ramp,
			issue: `Cell temperature climbs +${ramp.deltaY.toFixed(1)} °C over ${Math.round(ramp.deltaX)} s as cooling rejection lags heating.`,
			solutions: "Trigger predictive pre-chill ahead of steep elevation gradients instead of waiting for static cutoffs.",
		});
	}

	const peakDis = findExtremeWindow(xArr, result.columnData.power_kw, result.rowCount, "max", 150, undefined, rangeFilter);
	if (peakDis) {
		const over = peakDis.peakValue >= powerLimitKw;
		insights.push({
			id: "ev-peak-discharge",
			title: over ? "Power-Limit Discharge & Voltage Sag" : "Peak Climb Discharge & Voltage Sag",
			severity: over ? "warning" : "info",
			metricBadge: `+${peakDis.peakValue.toFixed(1)} kW (limit ±${powerLimitKw} kW)${formatMetricSuffix(result.columnData.voltage_v, peakDis.peakIndex, (v) => `${v.toFixed(0)} V`)}`,
			...peakDis,
			issue: "Steep climb pulls peak pack current, causing terminal voltage sag and I²R Joule heating.",
			solutions: "Cap continuous climb C-rate and pre-condition pack near 25–30 °C.",
		});
	}

	const peakRegen = findExtremeWindow(xArr, result.columnData.power_kw, result.rowCount, "min", 150, undefined, rangeFilter);
	if (peakRegen && peakRegen.peakValue < 0) {
		const over = Math.abs(peakRegen.peakValue) >= powerLimitKw;
		insights.push({
			id: "ev-peak-regen",
			title: over ? "Regen Power-Limit Surge" : "Peak Mountain Regen Braking Surge",
			severity: over ? "warning" : "info",
			metricBadge: `${peakRegen.peakValue.toFixed(1)} kW regen`,
			...peakRegen,
			issue: "Steep descent pushes high charge current into cells; high SoC or temp increases lithium-plating risk.",
			solutions: "Taper max regen kW with temperature and SoC above 85% while blending friction brakes.",
		});
	}

	const worstEff = findExtremeWindow(xArr, result.columnData.efficiency_wh_km, result.rowCount, "max", 150, undefined, rangeFilter);
	if (worstEff && worstEff.peakValue > 0) {
		insights.push({
			id: "ev-worst-efficiency",
			title: "Highest Energy Intensity Grade",
			severity: "info",
			metricBadge: `${Math.round(worstEff.peakValue).toLocaleString()} Wh/km`,
			...worstEff,
			issue: "Steep uphill grade concentrates potential-energy draw per kilometer traveled.",
			solutions: "Maintain steady climb speed and recapture energy smoothly on the descent.",
		});
	}

	return { kpis, insights };
}

export const evCartridge: DomainConfig = {
	id: "ev",
	name: "EV Battery",
	codename: "ThermalLab",
	subtitle: "50,000-row hilly drive cycle · Time-bucketed energy & regen",
	accentColor: "#34d399",
	featureBadge: "Time Bucketing · SUM() OVER",
	xColumn: "bucket_s",
	xLabel: "Elapsed Drive Time",
	xUnit: "s",
	playbackTimeColumn: "bucket_s",
	controls: EV_CONTROLS,
	regime: {
		column: "drive_mode",
		colors: { Climb: "#f59e0b", Cruise: "#64748b", "Regen Descent": "#34d399" },
	},
	hud: {
		phaseColumn: "drive_mode",
		alertColumn: "is_thermal_alert",
		alertLabel: "THERMAL",
		gauges: [
			{ column: "power_kw", label: "PWR", unit: "kW", min: -75, max: 90, decimals: 1, color: "#34d399" },
			{ column: "cell_temp_c", label: "TEMP", unit: "°C", min: 24, max: 50, decimals: 1, color: "#f59e0b" },
			{ column: "soc_pct", label: "SoC", unit: "%", min: 0, max: 100, decimals: 1, color: "#22d3ee" },
			{ column: "speed_kph", label: "SPD", unit: "km/h", min: 0, max: 140, decimals: 0, color: "#38bdf8" },
		],
	},
	spatial: {
		title: "Mountain Drive Route (km)",
		description: "Mountain loop route colored by elevation, cell temperature, or power. Red markers flag thermal hotspots.",
		xColumn: "x",
		yColumn: "y",
		defaultColorColumn: "elevation_m",
		closedLoop: true,
		flagColumn: "is_thermal_alert",
		flagLabel: "thermal alerts",
		flagColor: "#f43f5e",
		colorOptions: [
			{ column: "elevation_m", label: "Elevation", unit: "m", scale: "sequential" },
			{ column: "cell_temp_c", label: "Cell Temp", unit: "°C", scale: "sequential" },
			{ column: "power_kw", label: "Pack Power", unit: "kW", scale: "diverging" },
			{ column: "soc_pct", label: "State of Charge", unit: "%", scale: "sequential" },
			{ column: "efficiency_wh_km", label: "Energy Rate", unit: "Wh/km", scale: "diverging" },
		],
	},
	scatter: {
		title: "Pack I–V Voltage Sag Curve",
		xColumn: "current_a",
		xLabel: "Pack Current",
		xUnit: "A",
		yColumn: "voltage_v",
		yLabel: "Pack Voltage",
		yUnit: "V",
		colorColumn: "cell_temp_c",
		colorScale: "sequential",
		yMin: 370,
		yMax: 425,
		referenceShapes: [
			{ kind: "vline", x: 0, label: "0 A (Regen | Draw)", color: "#34d399" },
		],
	},
	traces: [
		{ column: "speed_kph", label: "Vehicle Speed", unit: "km/h", color: "#38bdf8", defaultVisible: true, areaFill: true, yMin: 0, yMax: 140 },
		{
			column: "power_kw",
			label: "Pack Power (+Discharge / -Regen)",
			unit: "kW",
			color: "#34d399",
			defaultVisible: true,
			areaFill: true,
			zeroLine: true,
			flagColumn: "is_power_limit",
			flagColor: "#fb923c",
			threshold: { paramId: "powerLimitKw", mode: "symmetricZero", color: "#fb923c" },
		},
		{
			column: "cell_temp_c",
			label: "Peak Cell Temp",
			unit: "°C",
			color: "#f59e0b",
			defaultVisible: true,
			yMin: 24,
			yMax: 50,
			flagColumn: "is_thermal_alert",
			flagColor: "#f43f5e",
			threshold: { paramId: "tempAlertC", color: "#f43f5e" },
		},
		{ column: "net_energy_kwh", label: "Cumulative Net Energy", unit: "kWh", color: "#cbd5e1", defaultVisible: true, areaFill: true },
		{ column: "soc_pct", label: "State of Charge (SoC)", unit: "%", color: "#22d3ee", defaultVisible: false, areaFill: true, yMin: 0, yMax: 100 },
		{ column: "voltage_v", label: "Pack Voltage", unit: "V", color: "#a78bfa", defaultVisible: false, yMin: 360, yMax: 430 },
		{ column: "current_a", label: "Pack Current", unit: "A", color: "#fb923c", defaultVisible: false, zeroLine: true },
		{ column: "elevation_m", label: "Route Elevation", unit: "m", color: "#94a3b8", defaultVisible: false, areaFill: true },
		{ column: "regen_kwh", label: "Cumulative Regen", unit: "kWh", color: "#4ade80", defaultVisible: false, areaFill: true },
		{ column: "efficiency_wh_km", label: "Energy Rate", unit: "Wh/km", color: "#f472b6", defaultVisible: false, zeroLine: true },
	],
	sqlPresets: [
		{
			id: "ev-rint",
			label: "Pack Internal Resistance (regr_slope)",
			badge: "REGR_SLOPE",
			sql: `SELECT
	ROUND(-regr_slope(voltage_v, current_a) * 1000.0, 2) AS internal_resistance_mohm,
	ROUND(regr_r2(voltage_v, current_a), 5) AS iv_fit_r2,
	ROUND(MAX(cell_temp_c), 2) AS peak_temp_c,
	ROUND(arg_max(time_s, cell_temp_c), 1) AS peak_temp_time_s
FROM ev_drive_log;`,
		},
		{
			id: "ev-modes",
			label: "Drive Mode Energy Split (GROUP BY ALL)",
			badge: "MODES",
			sql: `SELECT
	CASE WHEN voltage_v * current_a / 1000.0 < -5.0 THEN 'Regen Descent' WHEN voltage_v * current_a / 1000.0 > 35.0 THEN 'Climb' ELSE 'Cruise' END AS drive_mode,
	COUNT(*) AS samples,
	ROUND(AVG(voltage_v * current_a / 1000.0), 2) AS avg_power_kw,
	ROUND(MAX(cell_temp_c), 2) AS peak_temp_c,
	ROUND(SUM((voltage_v * current_a / 1000.0) * 0.1 / 3600.0), 3) AS energy_kwh
FROM ev_drive_log
GROUP BY ALL
ORDER BY samples DESC;`,
		},
		{
			id: "ev-summarize",
			label: "Full Drive Cycle Profile (SUMMARIZE)",
			badge: "SUMMARIZE",
			sql: `SUMMARIZE SELECT speed_kph, elevation_m, voltage_v, current_a, cell_temp_c FROM ev_drive_log;`,
		},
	],
	initSql: `
CREATE OR REPLACE TABLE ev_drive_log AS
WITH seq AS (SELECT i, (i * 0.1)::DOUBLE AS time_s, (2.0 * PI() * i) / 50000.0 AS theta FROM generate_series(0, 49999) AS s(i)),
terrain AS (
	SELECT i, time_s, theta,
		ROUND(4.8 * COS(theta) + 1.4 * SIN(2.0 * theta - 0.5) - 0.7 * COS(3.0 * theta), 3) AS x,
		ROUND(3.6 * SIN(theta) + 1.1 * COS(2.0 * theta + 0.4) + 0.5 * SIN(4.0 * theta), 3) AS y,
		ROUND(380.0 + 240.0 * SIN(theta * 2.0 - 0.4) + 145.0 * COS(theta * 3.0 + 0.2) + 65.0 * SIN(theta * 6.0) + 30.0 * COS(theta * 11.0), 2) AS elevation_m
	FROM seq
),
dynamics AS (
	SELECT time_s, x, y, elevation_m,
		COALESCE(LEAD(elevation_m, 20) OVER (ORDER BY time_s) - elevation_m, 0.0) AS d_elev,
		ROUND(GREATEST(18.0, LEAST(126.0, 74.0 + 24.0 * SIN(time_s * 0.0045) + 16.0 * COS(time_s * 0.013) - 12.0 * GREATEST(-1.0, LEAST(1.0, COALESCE(LEAD(elevation_m, 20) OVER (ORDER BY time_s) - elevation_m, 0.0) * 0.25)))), 2) AS speed_kph
	FROM terrain
),
electrical AS (
	SELECT time_s, x, y, elevation_m, speed_kph,
		ROUND((speed_kph * 0.85) + (d_elev * 52.0) + 22.0 * SIN(time_s * 0.035), 2) AS current_a
	FROM dynamics
)
SELECT
	time_s, x, y, elevation_m, speed_kph,
	ROUND(404.0 - current_a * 0.065, 2) AS voltage_v,
	current_a,
	ROUND(
		28.5
		+ 0.00085 * AVG(POWER(GREATEST(0.0, current_a), 1.85)) OVER (ORDER BY time_s ROWS BETWEEN 1800 PRECEDING AND CURRENT ROW)
		+ 12.5 * EXP(-POWER((time_s - 1850.0) / 360.0, 2))
		+ 15.5 * EXP(-POWER((time_s - 3750.0) / 320.0, 2)),
		2
	) AS cell_temp_c
FROM electrical;
`.trim(),
	buildQuery: (params) => {
		const { bucketSeconds, tempAlertC, packCapacityKwh, powerLimitKw } = resolveParams(EV_CONTROLS, params);

		return `WITH bucketed AS (
	SELECT
		FLOOR(time_s / ${bucketSeconds}.0) * ${bucketSeconds}.0 AS bucket_s,
		AVG(x) AS x, AVG(y) AS y, AVG(speed_kph) AS speed_kph, AVG(elevation_m) AS elevation_m,
		AVG(voltage_v) AS voltage_v, AVG(current_a) AS current_a,
		MAX(cell_temp_c) AS cell_temp_c,
		AVG(voltage_v * current_a) / 1000.0 AS power_kw
	FROM ev_drive_log
	GROUP BY bucket_s
)
SELECT
	bucket_s, ROUND(x, 3) AS x, ROUND(y, 3) AS y, ROUND(speed_kph, 1) AS speed_kph, ROUND(elevation_m, 1) AS elevation_m,
	ROUND(voltage_v, 2) AS voltage_v, ROUND(current_a, 1) AS current_a, ROUND(cell_temp_c, 2) AS cell_temp_c, ROUND(power_kw, 2) AS power_kw,
	ROUND(SUM(power_kw * ${bucketSeconds}.0 / 3600.0) OVER (ORDER BY bucket_s), 3) AS net_energy_kwh,
	ROUND(GREATEST(5.0, 92.0 - (SUM(power_kw * ${bucketSeconds}.0 / 3600.0) OVER (ORDER BY bucket_s) / ${packCapacityKwh}.0) * 100.0), 2) AS soc_pct,
	ROUND(SUM(CASE WHEN power_kw < 0 THEN -power_kw * ${bucketSeconds}.0 / 3600.0 ELSE 0.0 END) OVER (ORDER BY bucket_s), 3) AS regen_kwh,
	ROUND((power_kw * 1000.0) / GREATEST(10.0, speed_kph), 1) AS efficiency_wh_km,
	CASE WHEN power_kw < -5.0 THEN 'Regen Descent' WHEN power_kw > 35.0 THEN 'Climb' ELSE 'Cruise' END AS drive_mode,
	CASE WHEN cell_temp_c >= ${tempAlertC} THEN 1 ELSE 0 END AS is_thermal_alert,
	CASE WHEN ABS(power_kw) >= ${powerLimitKw} THEN 1 ELSE 0 END AS is_power_limit
FROM bucketed
ORDER BY bucket_s;`;
	},
	analyzeSession: analyzeEvSession,
	analyzeAlerts: (result, params, rangeFilter) => {
		const { bucketSeconds, tempAlertC } = resolveParams(EV_CONTROLS, params);
		const xArr = result.columnData.bucket_s;
		const tempArr = result.columnData.cell_temp_c;

		const defs: Record<string, AlertCategoryDef> = {
			"critical-overtemp": { label: "Critical Over-Temp", description: `Peak cell temp ≥ ${(tempAlertC + 3).toFixed(0)} °C or ≥ 45 °C requiring mandatory power derating.`, severity: "critical" },
			"regen-while-hot": { label: "High-Temp Regen Charging", description: `Regen charging into cells already at or above ${tempAlertC} °C.`, severity: "warning" },
			"climb-discharge": { label: "Climb-Load Joule Heating", description: `Sustained uphill discharge current pushing cells past ${tempAlertC} °C.`, severity: "warning" },
			"thermal-soak": { label: "Thermal Soak / Cooling Lag", description: `Thermal inertia keeping cells above ${tempAlertC} °C while cooling catches up.`, severity: "info" },
			"threshold-exceedance": { label: "Thermal Threshold Exceedance", description: `Samples with is_thermal_alert = 1 above ${tempAlertC} °C.`, severity: "warning" },
		};
		const order = ["critical-overtemp", "regen-while-hot", "climb-discharge", "thermal-soak", "threshold-exceedance"];
		const episodes = collectFlagEpisodes(xArr, result.columnData.is_thermal_alert, tempArr, result.rowCount, Math.max(25, bucketSeconds * 2), 120, "max", rangeFilter);

		const alerts = episodes.map((ep, idx) => {
			const tS = computeEpisodeStats(tempArr, ep.indices);
			const pS = computeEpisodeStats(result.columnData.power_kw, ep.indices);
			const cS = computeEpisodeStats(result.columnData.current_a, ep.indices);
			const eS = computeEpisodeStats(result.columnData.elevation_m, ep.indices);
			const socS = computeEpisodeStats(result.columnData.soc_pct, ep.indices);
			const peakT = tS?.max ?? null;
			const excess = peakT !== null ? peakT - tempAlertC : null;
			const avgP = pS?.avg ?? null;
			const elevText = eS && eS.count >= 2 ? `${eS.first.toFixed(0)} → ${eS.last.toFixed(0)} m (${eS.last - eS.first >= 0 ? "+" : ""}${(eS.last - eS.first).toFixed(0)} m)` : null;
			const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, "s");

			let categoryId = "threshold-exceedance";
			let severity: InsightSeverity = "warning";
			let title = `Thermal Excursion #${idx + 1}`;
			let cause = "Pack temperature exceeded the active thermal alert threshold.";
			let recommendation = "Increase coolant pump and radiator fan duty until cells cool below limit.";

			if (peakT !== null && (peakT >= tempAlertC + 3 || peakT >= 45)) {
				categoryId = "critical-overtemp";
				severity = "critical";
				title = "Critical Pack Over-Temperature";
				cause = `Heat generation outpaced cooling, reaching +${excess!.toFixed(1)} °C over ${tempAlertC} °C.`;
				recommendation = "Apply immediate discharge/regen derating and command 100% chiller flow.";
			} else if (avgP !== null && avgP < -5) {
				categoryId = "regen-while-hot";
				severity = excess !== null && excess >= 1.5 ? "critical" : "warning";
				title = "Hot-Cell Regenerative Braking";
				cause = `Steep descent drove ${avgP.toFixed(1)} kW avg regen charging into cells above ${tempAlertC} °C.`;
				recommendation = "Taper regen power above 40 °C while blending hydraulic friction brakes.";
			} else if (avgP !== null && (avgP >= 35 || (cS !== null && cS.max >= 120))) {
				categoryId = "climb-discharge";
				severity = "warning";
				title = "Climb-Load Discharge Heating";
				cause = `Sustained uphill discharge (${avgP.toFixed(1)} kW avg) drove elevated I²R heating.`;
				recommendation = "Pre-cool cells ahead of climbs and cap continuous C-rate.";
			} else if (pS !== null) {
				categoryId = "thermal-soak";
				severity = excess !== null && excess >= 1.5 ? "warning" : "info";
				title = "Post-Load Thermal Soak";
				cause = `Thermal mass retained prior climb heat under ${avgP!.toFixed(1)} kW avg load.`;
				recommendation = "Extend post-climb pump/fan hysteresis to flush core heat faster.";
			}

			return buildEpisodeAlert(ep, defs, {
				id: `ev-alert-${idx}`,
				categoryId,
				title,
				severity,
				metricBadge: peakT !== null ? `${peakT.toFixed(1)} °C (+${excess!.toFixed(1)} °C)` : `${ep.pointCount} buckets`,
				thresholdLabel: `cell_temp_c >= ${tempAlertC} °C`,
				telemetryFacts: compactFacts([
					["Buckets", ep.pointCount.toLocaleString()],
					["Window", rangeText],
					["Temp Range", tS ? `${tS.min.toFixed(1)}–${tS.max.toFixed(1)} °C` : null],
					["Avg Power", pS ? `${pS.avg >= 0 ? "+" : ""}${pS.avg.toFixed(1)} kW` : null],
					["Elevation", elevText],
					["Min SoC", socS ? `${socS.min.toFixed(1)}%` : null],
				]),
				explanation: peakT !== null
					? `${ep.pointCount.toLocaleString()} buckets across ${rangeText} reached ${peakT.toFixed(1)} °C (+${excess!.toFixed(1)} °C over limit).`
					: `${ep.pointCount.toLocaleString()} buckets across ${rangeText} triggered is_thermal_alert = 1.`,
				cause,
				recommendation,
			});
		});

		return assembleAlertReport("EV Thermal Alerts", `Flagged when bucket peak cell_temp_c >= ${tempAlertC} °C (${bucketSeconds}s buckets)`, defs, order, alerts);
	},
};
