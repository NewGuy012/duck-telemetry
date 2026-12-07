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
	findExtremeWindow,
	findFlagClusters,
	findMaxSlopeWindow,
	formatAxisRange,
	formatMetricSuffix,
	resolveParams,
} from "./analysisHelpers";

const EV_CONTROLS: ControlDef[] = [
	{
		id: "bucketSeconds",
		label: "Downsample",
		min: 1,
		max: 30,
		step: 1,
		defaultValue: 5,
		unit: "s",
	},
	{
		id: "tempAlertC",
		label: "Temp Alert",
		min: 32,
		max: 50,
		step: 1,
		defaultValue: 42,
		unit: "°C",
	},
	{
		id: "packCapacityKwh",
		label: "Pack Size",
		min: 50,
		max: 100,
		step: 5,
		defaultValue: 75,
		unit: "kWh",
	},
	{
		id: "powerLimitKw",
		label: "Power Limit",
		min: 40,
		max: 85,
		step: 5,
		defaultValue: 65,
		unit: "kW",
		format: (v) => `±${v} kW`,
	},
];

function analyzeEvSession(
	result: QueryResult,
	params: Record<string, number>,
	rangeFilter?: XRangeFilter,
): SessionAnalysis {
	const insights: EngineeringInsight[] = [];
	const kpis: TelemetryKpi[] = [];
	const xArr = result.columnData.bucket_s;
	if (!xArr || result.rowCount === 0) return { kpis, insights };

	const { tempAlertC, packCapacityKwh, powerLimitKw } = resolveParams(
		EV_CONTROLS,
		params,
	);

	// KPI Strip
	const netStats = computeAxisRangeStats(
		result.columnData.net_energy_kwh,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	const regenStats = computeAxisRangeStats(
		result.columnData.regen_kwh,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	const netKwh = netStats
		? rangeFilter
			? netStats.last - netStats.first
			: netStats.last
		: null;
	const regenKwh = regenStats
		? rangeFilter
			? regenStats.last - regenStats.first
			: regenStats.last
		: null;

	if (netKwh !== null) {
		kpis.push({
			id: "ev-kpi-net",
			label: rangeFilter ? "Slice Net Energy" : "Net Energy",
			value: `${netKwh >= 0 ? "+" : ""}${netKwh.toFixed(2)} kWh`,
			detail:
				netKwh < 0 ? "Net regenerative descent" : "Net battery draw",
			tone: netKwh < 0 ? "positive" : "neutral",
		});
	}

	if (regenKwh !== null) {
		const grossDischarge =
			netKwh !== null ? Math.max(netKwh + regenKwh, 0) : 0;
		const recoveryPct =
			grossDischarge > 0.05 ? (regenKwh / grossDischarge) * 100 : 0;
		kpis.push({
			id: "ev-kpi-regen",
			label: "Regen Recovered",
			value: `${regenKwh.toFixed(2)} kWh`,
			detail:
				grossDischarge > 0.05
					? `${recoveryPct.toFixed(1)}% of gross draw`
					: "Descent recovery",
			tone: regenKwh > 0.5 ? "positive" : "neutral",
		});
	}

	const effStats = computeAxisRangeStats(
		result.columnData.efficiency_wh_km,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	if (effStats) {
		kpis.push({
			id: "ev-kpi-eff",
			label: "Avg Energy Rate",
			value: `${Math.round(effStats.avg).toLocaleString()} Wh/km`,
			detail: `Range ${Math.round(effStats.min)}–${Math.round(effStats.max)} Wh/km`,
			tone: effStats.avg > 280 ? "warning" : "neutral",
		});
	}

	const socStats = computeAxisRangeStats(
		result.columnData.soc_pct,
		xArr,
		result.rowCount,
		rangeFilter,
	);
	if (socStats) {
		const socDelta = socStats.last - socStats.first;
		kpis.push({
			id: "ev-kpi-soc",
			label: `SoC (${packCapacityKwh} kWh)`,
			value: `${socStats.first.toFixed(1)}→${socStats.last.toFixed(1)}%`,
			detail: `${socDelta >= 0 ? "+" : ""}${socDelta.toFixed(1)}% Δ`,
			tone: socStats.min < 15 ? "critical" : socDelta > 0 ? "positive" : "neutral",
		});
	}

	// Engineering POIs (slice-aware)
	const thermalClusters = findFlagClusters(
		xArr,
		result.columnData.is_thermal_alert,
		result.columnData.cell_temp_c,
		result.rowCount,
		150,
		140,
		"max",
		rangeFilter,
	);

	if (thermalClusters.length > 0) {
		thermalClusters.slice(0, 2).forEach((cluster, idx) => {
			insights.push({
				id: `ev-thermal-${idx}`,
				title:
					idx === 0
						? "Primary Cell Thermal Hotspot"
						: "Secondary Thermal Excursion",
				severity: idx === 0 ? "critical" : "warning",
				metricBadge: `${cluster.peakValue.toFixed(1)} °C (alert ${tempAlertC} °C)`,
				startX: cluster.startX,
				endX: cluster.endX,
				peakIndex: cluster.peakIndex,
				issue: `Sustained climb current drives peak cell temperature ${(cluster.peakValue - tempAlertC).toFixed(1)} °C above the ${tempAlertC} °C alert threshold, accelerating lithium-ion aging.`,
				solutions:
					"Pre-cool battery loop before steep grades, ramp coolant pump & radiator fan to 100%, and apply gradual discharge power derating above 40 °C.",
			});
		});
	} else {
		const maxTemp = findExtremeWindow(
			xArr,
			result.columnData.cell_temp_c,
			result.rowCount,
			"max",
			160,
			undefined,
			rangeFilter,
		);
		if (maxTemp) {
			insights.push({
				id: "ev-temp-peak",
				title: "Peak Pack Temperature Zone",
				severity: "info",
				metricBadge: `${maxTemp.peakValue.toFixed(1)} °C peak`,
				startX: maxTemp.startX,
				endX: maxTemp.endX,
				peakIndex: maxTemp.peakIndex,
				issue: `Peak cell temperature remains below the ${tempAlertC} °C limit, peaking after sustained uphill current draw.`,
				solutions:
					"Lower Temp Alert threshold to isolate warming clusters earlier or increase chiller duty cycle ahead of climb segments.",
			});
		}
	}

	const thermalRamp = findMaxSlopeWindow(
		xArr,
		result.columnData.cell_temp_c,
		result.rowCount,
		120,
		"max",
		120,
		rangeFilter,
	);
	if (thermalRamp && thermalRamp.deltaY > 0.5) {
		const cPerMin = thermalRamp.slopePerX * 60;
		insights.push({
			id: "ev-thermal-ramp",
			title: "Fastest Thermal Ramp Rate",
			severity: cPerMin >= 1.2 ? "warning" : "info",
			metricBadge: `+${cPerMin.toFixed(2)} °C/min (+${thermalRamp.deltaY.toFixed(1)} °C)`,
			startX: thermalRamp.startX,
			endX: thermalRamp.endX,
			peakIndex: thermalRamp.peakIndex,
			issue: `Cell temperature climbs +${thermalRamp.deltaY.toFixed(1)} °C over ${Math.round(thermalRamp.deltaX)} s, indicating cooling rejection lagging heat generation before peak temp arrives.`,
			solutions:
				"Trigger predictive coolant pre-chill ahead of sustained positive elevation gradients rather than waiting for static temperature cutoffs.",
		});
	}

	const peakDischarge = findExtremeWindow(
		xArr,
		result.columnData.power_kw,
		result.rowCount,
		"max",
		150,
		undefined,
		rangeFilter,
	);
	if (peakDischarge) {
		const voltText = formatMetricSuffix(
			result.columnData.voltage_v,
			peakDischarge.peakIndex,
			(v) => `${v.toFixed(0)} V`,
		);
		const overLimit = peakDischarge.peakValue >= powerLimitKw;
		insights.push({
			id: "ev-peak-discharge",
			title: overLimit
				? "Power-Limit Discharge & Voltage Sag"
				: "Peak Climb Discharge & Voltage Sag",
			severity: overLimit ? "warning" : "info",
			metricBadge: `+${peakDischarge.peakValue.toFixed(1)} kW (limit ±${powerLimitKw} kW)${voltText}`,
			startX: peakDischarge.startX,
			endX: peakDischarge.endX,
			peakIndex: peakDischarge.peakIndex,
			issue:
				"Combined speed and steep elevation climb pull peak pack current, causing terminal voltage sag and elevated I²R Joule heating.",
			solutions:
				"Limit peak continuous C-rate on sustained climbs, smooth torque pedal map, and ensure pack pre-conditioning near 25–30 °C.",
		});
	}

	const peakRegen = findExtremeWindow(
		xArr,
		result.columnData.power_kw,
		result.rowCount,
		"min",
		150,
		undefined,
		rangeFilter,
	);
	if (peakRegen && peakRegen.peakValue < 0) {
		const exceedsRegenLimit = Math.abs(peakRegen.peakValue) >= powerLimitKw;
		insights.push({
			id: "ev-peak-regen",
			title: exceedsRegenLimit
				? "Regen Power-Limit Surge"
				: "Peak Mountain Regen Braking Surge",
			severity: exceedsRegenLimit ? "warning" : "info",
			metricBadge: `${peakRegen.peakValue.toFixed(1)} kW regen`,
			startX: peakRegen.startX,
			endX: peakRegen.endX,
			peakIndex: peakRegen.peakIndex,
			issue:
				"Steep descent pushes high charging current into cells; at high SoC or elevated temperature, lithium plating risk requires regen tapering.",
			solutions:
				"Dynamically taper max regen kW with cell temperature and SoC above 85%, blending hydraulic friction brakes seamlessly.",
		});
	}

	const worstEff = findExtremeWindow(
		xArr,
		result.columnData.efficiency_wh_km,
		result.rowCount,
		"max",
		150,
		undefined,
		rangeFilter,
	);
	if (worstEff && worstEff.peakValue > 0) {
		insights.push({
			id: "ev-worst-efficiency",
			title: "Highest Energy Intensity Grade",
			severity: "info",
			metricBadge: `${Math.round(worstEff.peakValue).toLocaleString()} Wh/km`,
			startX: worstEff.startX,
			endX: worstEff.endX,
			peakIndex: worstEff.peakIndex,
			issue:
				"Steep uphill climb combined with low-to-moderate vehicle speed concentrates potential-energy gain per kilometer traveled.",
			solutions:
				"Maintain steady target climb velocity to avoid repeated acceleration surges and recapture potential energy cleanly on the following descent.",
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
	spatial: {
		title: "Mountain Drive Route (km)",
		description:
			"Mountain loop route colored by elevation, cell temperature, or pack power. Red markers indicate thermal alert hotspots.",
		xColumn: "x",
		yColumn: "y",
		defaultColorColumn: "elevation_m",
		closedLoop: true,
		flagColumn: "is_thermal_alert",
		flagLabel: "thermal alerts",
		flagColor: "#f43f5e",
		colorOptions: [
			{
				column: "elevation_m",
				label: "Elevation",
				unit: "m",
				scale: "sequential",
			},
			{
				column: "cell_temp_c",
				label: "Cell Temp",
				unit: "°C",
				scale: "sequential",
			},
			{
				column: "power_kw",
				label: "Pack Power",
				unit: "kW",
				scale: "diverging",
			},
			{
				column: "soc_pct",
				label: "State of Charge",
				unit: "%",
				scale: "sequential",
			},
			{
				column: "efficiency_wh_km",
				label: "Energy Rate",
				unit: "Wh/km",
				scale: "diverging",
			},
		],
	},
	traces: [
		{
			column: "speed_kph",
			label: "Vehicle Speed",
			unit: "km/h",
			color: "#38bdf8",
			defaultVisible: true,
			areaFill: true,
			yMin: 0,
			yMax: 140,
		},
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
		},
		{
			column: "net_energy_kwh",
			label: "Cumulative Net Energy",
			unit: "kWh",
			color: "#cbd5e1",
			defaultVisible: true,
			areaFill: true,
		},
		{
			column: "soc_pct",
			label: "State of Charge (SoC)",
			unit: "%",
			color: "#22d3ee",
			defaultVisible: false,
			areaFill: true,
			yMin: 0,
			yMax: 100,
		},
		{
			column: "voltage_v",
			label: "Pack Voltage",
			unit: "V",
			color: "#a78bfa",
			defaultVisible: false,
			yMin: 360,
			yMax: 430,
		},
		{
			column: "current_a",
			label: "Pack Current",
			unit: "A",
			color: "#fb923c",
			defaultVisible: false,
			zeroLine: true,
		},
		{
			column: "elevation_m",
			label: "Route Elevation",
			unit: "m",
			color: "#94a3b8",
			defaultVisible: false,
			areaFill: true,
		},
		{
			column: "regen_kwh",
			label: "Cumulative Regen",
			unit: "kWh",
			color: "#4ade80",
			defaultVisible: false,
			areaFill: true,
		},
		{
			column: "efficiency_wh_km",
			label: "Energy Rate",
			unit: "Wh/km",
			color: "#f472b6",
			defaultVisible: false,
			zeroLine: true,
		},
	],
	initSql: `
CREATE OR REPLACE TABLE ev_drive_log AS
WITH seq AS (
	SELECT i, (i * 0.1)::DOUBLE AS time_s, (2.0 * PI() * i) / 50000.0 AS theta
	FROM generate_series(0, 49999) AS s(i)
),
terrain AS (
	SELECT
		i, time_s, theta,
		ROUND(4.8 * COS(theta) + 1.4 * SIN(2.0 * theta - 0.5) - 0.7 * COS(3.0 * theta), 3) AS x,
		ROUND(3.6 * SIN(theta) + 1.1 * COS(2.0 * theta + 0.4) + 0.5 * SIN(4.0 * theta), 3) AS y,
		ROUND(
			380.0
			+ 240.0 * SIN(theta * 2.0 - 0.4)
			+ 145.0 * COS(theta * 3.0 + 0.2)
			+ 65.0 * SIN(theta * 6.0)
			+ 30.0 * COS(theta * 11.0),
			2
		) AS elevation_m
	FROM seq
),
dynamics AS (
	SELECT
		time_s, x, y, elevation_m,
		COALESCE(LEAD(elevation_m, 20) OVER (ORDER BY time_s) - elevation_m, 0.0) AS d_elev,
		ROUND(GREATEST(18.0, LEAST(126.0,
			74.0
			+ 24.0 * SIN(time_s * 0.0045)
			+ 16.0 * COS(time_s * 0.013)
			- 12.0 * GREATEST(-1.0, LEAST(1.0, COALESCE(LEAD(elevation_m, 20) OVER (ORDER BY time_s) - elevation_m, 0.0) * 0.25))
		)), 2) AS speed_kph
	FROM terrain
),
electrical AS (
	SELECT
		time_s, x, y, elevation_m, speed_kph,
		ROUND((speed_kph * 0.85) + (d_elev * 52.0) + 22.0 * SIN(time_s * 0.035), 2) AS current_a
	FROM dynamics
)
SELECT
	time_s,
	x,
	y,
	elevation_m,
	speed_kph,
	ROUND(404.0 - current_a * 0.065, 2) AS voltage_v,
	current_a,
	ROUND(
		28.5
		+ 0.00085 * AVG(POWER(GREATEST(0.0, current_a), 1.85)) OVER (
			ORDER BY time_s
			ROWS BETWEEN 1800 PRECEDING AND CURRENT ROW
		)
		+ 12.5 * EXP(-POWER((time_s - 1850.0) / 360.0, 2))
		+ 15.5 * EXP(-POWER((time_s - 3750.0) / 320.0, 2)),
		2
	) AS cell_temp_c
FROM electrical;
`.trim(),
	buildQuery: (params) => {
		const {
			bucketSeconds,
			tempAlertC,
			packCapacityKwh,
			powerLimitKw,
		} = resolveParams(EV_CONTROLS, params);

		return `WITH bucketed AS (
	SELECT
		FLOOR(time_s / ${bucketSeconds}.0) * ${bucketSeconds}.0 AS bucket_s,
		AVG(x) AS x,
		AVG(y) AS y,
		AVG(speed_kph) AS speed_kph,
		AVG(elevation_m) AS elevation_m,
		AVG(voltage_v) AS voltage_v,
		AVG(current_a) AS current_a,
		MAX(cell_temp_c) AS cell_temp_c,
		AVG(voltage_v * current_a) / 1000.0 AS power_kw
	FROM ev_drive_log
	GROUP BY bucket_s
)
SELECT
	bucket_s,
	ROUND(x, 3) AS x,
	ROUND(y, 3) AS y,
	ROUND(speed_kph, 1) AS speed_kph,
	ROUND(elevation_m, 1) AS elevation_m,
	ROUND(voltage_v, 2) AS voltage_v,
	ROUND(current_a, 1) AS current_a,
	ROUND(cell_temp_c, 2) AS cell_temp_c,
	ROUND(power_kw, 2) AS power_kw,
	ROUND(
		SUM(power_kw * ${bucketSeconds}.0 / 3600.0) OVER (ORDER BY bucket_s),
		3
	) AS net_energy_kwh,
	ROUND(
		GREATEST(5.0, 92.0 - (SUM(power_kw * ${bucketSeconds}.0 / 3600.0) OVER (ORDER BY bucket_s) / ${packCapacityKwh}.0) * 100.0),
		2
	) AS soc_pct,
	ROUND(
		SUM(CASE WHEN power_kw < 0 THEN -power_kw * ${bucketSeconds}.0 / 3600.0 ELSE 0.0 END) OVER (ORDER BY bucket_s),
		3
	) AS regen_kwh,
	ROUND((power_kw * 1000.0) / GREATEST(10.0, speed_kph), 1) AS efficiency_wh_km,
	CASE WHEN cell_temp_c >= ${tempAlertC} THEN 1 ELSE 0 END AS is_thermal_alert,
	CASE WHEN ABS(power_kw) >= ${powerLimitKw} THEN 1 ELSE 0 END AS is_power_limit
FROM bucketed
ORDER BY bucket_s;`;
	},
	analyzeResults: (result, params) =>
		analyzeEvSession(result, params).insights,
	analyzeSession: (result, params, rangeFilter) =>
		analyzeEvSession(result, params, rangeFilter),
	analyzeAlerts: (result, params, rangeFilter) => {
		const { bucketSeconds, tempAlertC } = resolveParams(EV_CONTROLS, params);
		const xArr = result.columnData.bucket_s;
		const flagArr = result.columnData.is_thermal_alert;
		const tempArr = result.columnData.cell_temp_c;

		const categoryDefs: Record<string, AlertCategoryDef> = {
			"critical-overtemp": {
				label: "Critical Over-Temp",
				description: `Peak cell temperature reaches ≥ ${(tempAlertC + 3).toFixed(0)} °C (+3 °C over threshold) or ≥ 45 °C, entering rapid SEI aging and mandatory power derating territory.`,
				severity: "critical",
			},
			"regen-while-hot": {
				label: "High-Temp Regen Charging",
				description: `Regenerative braking feeds negative charging current into cells already at or above ${tempAlertC} °C, elevating lithium-plating and thermal-runaway margin risks.`,
				severity: "warning",
			},
			"climb-discharge": {
				label: "Climb-Load Joule Heating",
				description: `Sustained uphill pack discharge drives high current (I²R resistive heating) that pushes cell temperature past the ${tempAlertC} °C threshold.`,
				severity: "warning",
			},
			"thermal-soak": {
				label: "Thermal Soak / Cooling Lag",
				description: `Thermal inertia keeps cells above ${tempAlertC} °C under moderate or mixed load after earlier climb heating while coolant heat rejection catches up.`,
				severity: "info",
			},
			"threshold-exceedance": {
				label: "Thermal Threshold Exceedance",
				description: `Samples flagged with is_thermal_alert = 1 above the active ${tempAlertC} °C temperature threshold.`,
				severity: "warning",
			},
		};
		const categoryOrder = [
			"critical-overtemp",
			"regen-while-hot",
			"climb-discharge",
			"thermal-soak",
			"threshold-exceedance",
		];

		const mergeGap = Math.max(25, bucketSeconds * 2);
		const episodes = collectFlagEpisodes(
			xArr,
			flagArr,
			tempArr,
			result.rowCount,
			mergeGap,
			120,
			"max",
			rangeFilter,
		);

		const alerts: TelemetryAlert[] = episodes.map((ep, idx) => {
			const tempStats = computeEpisodeStats(tempArr, ep.indices);
			const powerStats = computeEpisodeStats(
				result.columnData.power_kw,
				ep.indices,
			);
			const currentStats = computeEpisodeStats(
				result.columnData.current_a,
				ep.indices,
			);
			const elevStats = computeEpisodeStats(
				result.columnData.elevation_m,
				ep.indices,
			);
			const socStats = computeEpisodeStats(result.columnData.soc_pct, ep.indices);

			const peakTemp = tempStats?.max ?? null;
			const excess = peakTemp !== null ? peakTemp - tempAlertC : null;
			const avgPower = powerStats?.avg ?? null;
			const elevDelta =
				elevStats && elevStats.count >= 2
					? elevStats.last - elevStats.first
					: null;
			const elevText =
				elevDelta !== null
					? `${elevStats!.first.toFixed(0)} → ${elevStats!.last.toFixed(0)} m (${elevDelta >= 0 ? "+" : ""}${elevDelta.toFixed(0)} m)`
					: null;

			let categoryId = "threshold-exceedance";
			let severity: InsightSeverity = "warning";
			let title = `Thermal Excursion #${idx + 1}`;
			let cause =
				"Pack temperature exceeded the active thermal alert threshold during this drive window.";
			let recommendation =
				"Increase battery coolant pump and radiator fan duty and monitor thermal delta until cells cool below threshold.";

			if (peakTemp !== null && (peakTemp >= tempAlertC + 3 || peakTemp >= 45)) {
				categoryId = "critical-overtemp";
				severity = "critical";
				title = "Critical Pack Over-Temperature";
				cause = `Cumulative heat generation outpaced cooling rejection, pushing peak cell temperature +${excess!.toFixed(1)} °C past ${tempAlertC} °C${powerStats ? ` (avg power ${powerStats.avg >= 0 ? "+" : ""}${powerStats.avg.toFixed(1)} kW)` : ""}.`;
				recommendation =
					"Apply immediate discharge/regen power derating, command 100% chiller and coolant pump flow, and avoid high C-rate surges.";
			} else if (avgPower !== null && avgPower < -5) {
				categoryId = "regen-while-hot";
				severity = excess !== null && excess >= 1.5 ? "critical" : "warning";
				title = "Hot-Cell Regenerative Braking";
				cause = `Steep descent${elevText ? ` (${elevText})` : ""} drives net regenerative charging (avg ${avgPower.toFixed(1)} kW, peak ${powerStats!.min.toFixed(1)} kW) back into cells already above ${tempAlertC} °C.`;
				recommendation =
					"Taper maximum regen charging kW proportionally above 40 °C (and high SoC) while blending friction brakes on long descents.";
			} else if (
				avgPower !== null &&
				(avgPower >= 35 || (currentStats !== null && currentStats.max >= 120))
			) {
				categoryId = "climb-discharge";
				severity = "warning";
				title = "Climb-Load Discharge Heating";
				cause = `Sustained climb power${elevText ? ` (${elevText})` : ""} draws heavy discharge current${currentStats ? ` (up to ${currentStats.max.toFixed(0)} A)` : ""} and +${powerStats!.max.toFixed(1)} kW peak load, elevating I²R Joule heating.`;
				recommendation =
					"Pre-cool battery cells before steep grades, ramp coolant circulation early, and cap sustained climb C-rate.";
			} else if (powerStats !== null) {
				categoryId = "thermal-soak";
				severity = excess !== null && excess >= 1.5 ? "warning" : "info";
				title = "Post-Load Thermal Soak";
				cause = `Cell thermal mass retains prior climb heat even under moderate/mixed load (avg ${avgPower!.toFixed(1)} kW, peak +${powerStats.max.toFixed(1)} kW), delaying return below ${tempAlertC} °C.`;
				recommendation =
					"Extend post-climb cooling fan/pump hysteresis so coolant loop continues rejecting core heat after power tapers.";
			}

			const facts: Array<{ label: string; value: string }> = [
				{ label: "Buckets", value: ep.pointCount.toLocaleString() },
				{ label: "Window", value: formatAxisRange(ep.rawStartX, ep.rawEndX, "s") },
			];
			if (tempStats) {
				facts.push({
					label: "Temp Range",
					value: `${tempStats.min.toFixed(1)}–${tempStats.max.toFixed(1)} °C`,
				});
			}
			if (powerStats) {
				facts.push({
					label: "Avg Power",
					value: `${powerStats.avg >= 0 ? "+" : ""}${powerStats.avg.toFixed(1)} kW`,
				});
			}
			if (elevText) facts.push({ label: "Elevation", value: elevText });
			if (socStats) {
				facts.push({ label: "Min SoC", value: `${socStats.min.toFixed(1)}%` });
			}

			const rangeText = formatAxisRange(ep.rawStartX, ep.rawEndX, "s");
			const explanation =
				peakTemp !== null
					? `${ep.pointCount.toLocaleString()} time buckets across ${rangeText} reached or exceeded ${tempAlertC} °C, peaking at ${peakTemp.toFixed(1)} °C (+${excess!.toFixed(1)} °C above threshold).`
					: `${ep.pointCount.toLocaleString()} time buckets across ${rangeText} triggered the thermal alert flag (is_thermal_alert = 1).`;

			return {
				id: `ev-alert-${idx}`,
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
					peakTemp !== null
						? `${peakTemp.toFixed(1)} °C (+${excess!.toFixed(1)} °C)`
						: `${ep.pointCount} buckets`,
				thresholdLabel: `Threshold: cell_temp_c >= ${tempAlertC} °C`,
				telemetryFacts: facts,
				explanation,
				cause,
				recommendation,
			};
		});

		return assembleAlertReport(
			"EV Thermal Alerts",
			`Flagged when bucket peak cell_temp_c >= ${tempAlertC} °C (${bucketSeconds}s downsampling buckets)`,
			categoryDefs,
			categoryOrder,
			alerts,
		);
	},
};
