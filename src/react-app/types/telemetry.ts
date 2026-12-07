export type DomainId = "motorsport" | "aerospace" | "ev";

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
	controls: ControlDef[];
	spatial: SpatialConfig;
	traces: TraceDef[];
	initSql: string;
	buildQuery: (params: Record<string, number>) => string;
}

export interface QueryResult {
	columns: string[];
	columnData: Record<string, TelemetryColumn>;
	rowCount: number;
	executionTimeMs: number;
	sql: string;
}
