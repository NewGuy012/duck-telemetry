import type { DomainConfig, EngineeringInsight } from "../types/telemetry";
import { findExtremeWindow, findFlagClusters } from "./analysisHelpers";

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
	controls: [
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
	],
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
		const bucketSeconds = Math.max(1, Math.round(params.bucketSeconds ?? 5));
		const tempAlertC = Math.round(params.tempAlertC ?? 42);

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
		GREATEST(5.0, 92.0 - (SUM(power_kw * ${bucketSeconds}.0 / 3600.0) OVER (ORDER BY bucket_s) / 75.0) * 100.0),
		2
	) AS soc_pct,
	ROUND(
		SUM(CASE WHEN power_kw < 0 THEN -power_kw * ${bucketSeconds}.0 / 3600.0 ELSE 0.0 END) OVER (ORDER BY bucket_s),
		3
	) AS regen_kwh,
	ROUND((power_kw * 1000.0) / GREATEST(10.0, speed_kph), 1) AS efficiency_wh_km,
	CASE WHEN cell_temp_c >= ${tempAlertC} THEN 1 ELSE 0 END AS is_thermal_alert
FROM bucketed
ORDER BY bucket_s;`;
	},
	analyzeResults: (result, params) => {
		const insights: EngineeringInsight[] = [];
		const xArr = result.columnData.bucket_s;
		if (!xArr || result.rowCount === 0) return insights;

		const tempAlertC = Math.round(params.tempAlertC ?? 42);
		const thermalClusters = findFlagClusters(
			xArr,
			result.columnData.is_thermal_alert,
			result.columnData.cell_temp_c,
			result.rowCount,
			150,
			140,
			"max",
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

		const peakDischarge = findExtremeWindow(
			xArr,
			result.columnData.power_kw,
			result.rowCount,
			"max",
			150,
		);
		if (peakDischarge) {
			const voltVal = result.columnData.voltage_v?.[peakDischarge.peakIndex];
			const voltText =
				voltVal !== undefined ? ` · ${Number(voltVal).toFixed(0)} V` : "";
			insights.push({
				id: "ev-peak-discharge",
				title: "Peak Climb Discharge & Voltage Sag",
				severity: "warning",
				metricBadge: `+${peakDischarge.peakValue.toFixed(1)} kW${voltText}`,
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
		);
		if (peakRegen && peakRegen.peakValue < 0) {
			insights.push({
				id: "ev-peak-regen",
				title: "Peak Mountain Regen Braking Surge",
				severity: "info",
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

		return insights;
	},
};
