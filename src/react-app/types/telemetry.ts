import type { ColormapPreset } from "../utils/colorScales";

export type DomainId = "motorsport" | "aerospace" | "ev";
export type EngineStatus = "loading" | "ready" | "error";

export type ThemeMode = "dark" | "light";
export type FontSizePreset = "sm" | "md" | "lg";

export interface WorkbenchSettings {
	theme: ThemeMode;
	fontSize: FontSizePreset;
	colormap: ColormapPreset;
}

export const DEFAULT_WORKBENCH_SETTINGS: WorkbenchSettings = {
	theme: "dark",
	fontSize: "md",
	colormap: "telemetry",
};

export type TelemetryColumn = Float64Array | number[] | string[];

export interface ControlDef {
	id: string;
	label: string;
	min: number;
	max: number;
	step: number;
	defaultValue: number;
	unit?: string;
	format?: (value: number) => string;
}

export interface TraceDef {
	column: string;
	label: string;
	unit: string;
	color: string;
	defaultVisible?: boolean;
	areaFill?: boolean;
	yMin?: number;
	yMax?: number;
	zeroLine?: boolean;
	flagColumn?: string;
	flagColor?: string;
}

export interface SpatialColorOption {
	column: string;
	label: string;
	unit: string;
	scale: "sequential" | "diverging";
}

export interface SpatialConfig {
	title: string;
	description?: string;
	xColumn: string;
	yColumn: string;
	defaultColorColumn: string;
	colorOptions: SpatialColorOption[];
	closedLoop?: boolean;
	flagColumn?: string;
	flagLabel?: string;
	flagColor?: string;
}

export type InsightSeverity = "critical" | "warning" | "info";
export type KpiTone = "neutral" | "positive" | "warning" | "critical";

export const SEVERITY_ORDER: Record<InsightSeverity, number> = {
	critical: 0,
	warning: 1,
	info: 2,
};

export interface TelemetryKpi {
	id: string;
	label: string;
	value: string;
	detail?: string;
	tone?: KpiTone;
}

export interface SessionAnalysis {
	kpis: TelemetryKpi[];
	insights: EngineeringInsight[];
}

export interface XRangeFilter {
	startVal: number;
	endVal: number;
}

export interface AlertCategorySummary {
	id: string;
	label: string;
	description: string;
	severity: InsightSeverity;
}

export interface TelemetryAlert {
	id: string;
	categoryId: string;
	categoryLabel: string;
	title: string;
	severity: InsightSeverity;
	pointCount: number;
	startX: number;
	endX: number;
	focusStartX: number;
	focusEndX: number;
	peakIndex: number;
	metricBadge: string;
	thresholdLabel: string;
	telemetryFacts: Array<{ label: string; value: string }>;
	explanation: string;
	cause: string;
	recommendation: string;
}

export interface AlertReport {
	title: string;
	ruleSummary: string;
	totalFlaggedPoints: number;
	categories: AlertCategorySummary[];
	alerts: TelemetryAlert[];
}

export interface EngineeringInsight {
	id: string;
	title: string;
	severity: InsightSeverity;
	metricBadge: string;
	startX: number;
	endX: number;
	peakIndex: number;
	issue: string;
	solutions: string;
}

export interface DomainConfig {
	id: DomainId;
	name: string;
	codename: string;
	subtitle: string;
	accentColor: string;
	featureBadge: string;
	xColumn: string;
	xLabel: string;
	xUnit: string;
	playbackTimeColumn?: string;
	controls: ControlDef[];
	spatial: SpatialConfig;
	traces: TraceDef[];
	initSql: string;
	buildQuery: (params: Record<string, number>) => string;
	analyzeSession?: (
		result: QueryResult,
		params: Record<string, number>,
		rangeFilter?: XRangeFilter,
	) => SessionAnalysis;
	analyzeAlerts?: (
		result: QueryResult,
		params: Record<string, number>,
		rangeFilter?: XRangeFilter,
	) => AlertReport;
}

export interface QueryResult {
	columns: string[];
	columnData: Record<string, TelemetryColumn>;
	rowCount: number;
	executionTimeMs: number;
	sql: string;
}
