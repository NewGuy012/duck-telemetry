import * as duckdb from "@duckdb/duckdb-wasm";
import * as arrow from "apache-arrow";
import type { QueryResult, TelemetryColumn } from "../types/telemetry";

interface DuckDBEngine {
	db: duckdb.AsyncDuckDB;
	conn: duckdb.AsyncDuckDBConnection;
}

let enginePromise: Promise<DuckDBEngine> | null = null;
let queryQueue: Promise<unknown> = Promise.resolve();

function serializeTask<T>(task: () => Promise<T>): Promise<T> {
	const next = queryQueue.then(task, task);
	queryQueue = next.then(
		() => undefined,
		() => undefined,
	);
	return next;
}

async function initEngine(): Promise<DuckDBEngine> {
	const bundles = duckdb.getJsDelivrBundles();
	const bundle = await duckdb.selectBundle(bundles);
	if (!bundle.mainWorker) {
		throw new Error("DuckDB-Wasm did not return a Web Worker bundle URL.");
	}

	const workerBlob = new Blob([`importScripts("${bundle.mainWorker}");`], {
		type: "text/javascript",
	});
	const workerUrl = URL.createObjectURL(workerBlob);
	const worker = new Worker(workerUrl);
	URL.revokeObjectURL(workerUrl);

	const logger = new duckdb.VoidLogger();
	const db = new duckdb.AsyncDuckDB(logger, worker);

	try {
		await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
		const conn = await db.connect();
		return { db, conn };
	} catch (error) {
		await db.terminate().catch(() => undefined);
		throw error;
	}
}

export function getDuckDBEngine(): Promise<DuckDBEngine> {
	if (!enginePromise) {
		enginePromise = initEngine().catch((err) => {
			enginePromise = null;
			throw err;
		});
	}
	return enginePromise;
}

function isNumericArrowType(type: arrow.DataType): boolean {
	return (
		arrow.DataType.isFloat(type) ||
		arrow.DataType.isInt(type) ||
		arrow.DataType.isDecimal(type)
	);
}

function extractColumn(
	vector: arrow.Vector,
	rowCount: number,
): TelemetryColumn {
	const type = vector.type;

	if (arrow.DataType.isBool(type)) {
		const out = new Float64Array(rowCount);
		for (let i = 0; i < rowCount; i++) {
			const val = vector.get(i);
			out[i] = val === null ? Number.NaN : val ? 1 : 0;
		}
		return out;
	}

	if (isNumericArrowType(type)) {
		const out = new Float64Array(rowCount);
		const nullCount = vector.nullCount;

		if (nullCount === 0 && !arrow.DataType.isDecimal(type)) {
			const raw = vector.toArray();
			if (raw instanceof Float64Array && raw.length === rowCount) {
				return raw;
			}
			const typedOrArray = raw as ArrayLike<number | bigint>;
			if (
				(ArrayBuffer.isView(raw) || Array.isArray(raw)) &&
				typedOrArray.length === rowCount
			) {
				for (let i = 0; i < rowCount; i++) {
					out[i] = Number(typedOrArray[i]);
				}
				return out;
			}
		}

		for (let i = 0; i < rowCount; i++) {
			const val = vector.get(i);
			out[i] = val === null || val === undefined ? Number.NaN : Number(val);
		}
		return out;
	}

	const strings: string[] = new Array(rowCount);
	for (let i = 0; i < rowCount; i++) {
		const val = vector.get(i);
		strings[i] = val === null || val === undefined ? "" : String(val);
	}
	return strings;
}

export async function runDuckDBQuery(sql: string): Promise<QueryResult> {
	return serializeTask(async () => {
		const { conn } = await getDuckDBEngine();
		const startedAt = performance.now();
		const table = await conn.query(sql);
		const executionTimeMs = performance.now() - startedAt;

		const rowCount = table.numRows;
		const columns = table.schema.fields.map((field) => field.name);
		const columnData: Record<string, TelemetryColumn> = {};

		for (const name of columns) {
			const vec = table.getChild(name);
			columnData[name] = vec
				? extractColumn(vec, rowCount)
				: new Float64Array(0);
		}

		return {
			columns,
			columnData,
			rowCount,
			executionTimeMs,
			sql,
		};
	});
}

export async function runDuckDBStatement(sql: string): Promise<number> {
	return serializeTask(async () => {
		const { conn } = await getDuckDBEngine();
		const startedAt = performance.now();
		await conn.query(sql);
		return performance.now() - startedAt;
	});
}

export async function runDuckDBExplain(
	sql: string,
): Promise<{ plan: string; executionTimeMs: number }> {
	return serializeTask(async () => {
		const { conn } = await getDuckDBEngine();
		const sanitized = sql.trim().replace(/;+\s*$/, "");
		const explainSql = /^\s*EXPLAIN\b/i.test(sanitized)
			? sanitized
			: `EXPLAIN ${sanitized}`;

		const startedAt = performance.now();
		const table = await conn.query(explainSql);
		const executionTimeMs = performance.now() - startedAt;

		const valueVec =
			table.getChild("explain_value") ?? table.getChildAt(table.numCols - 1);
		const lines: string[] = [];
		for (let i = 0; i < table.numRows; i++) {
			const val = valueVec?.get(i);
			if (val !== null && val !== undefined) {
				lines.push(String(val));
			}
		}

		return {
			plan: lines.join("\n"),
			executionTimeMs,
		};
	});
}
