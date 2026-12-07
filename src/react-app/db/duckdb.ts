import * as duckdb from "@duckdb/duckdb-wasm";
import type { QueryResult, TelemetryColumn } from "../types/telemetry";
import { prepareExplainSql } from "../utils/sqlHighlight";

interface DuckDBEngine {
	db: duckdb.AsyncDuckDB;
	conn: duckdb.AsyncDuckDBConnection;
	initializedCartridges: Set<string>;
}

// Arrow IPC physical type IDs (stable spec constants; avoids direct apache-arrow import).
const ARROW_INT = 2;
const ARROW_FLOAT = 3;
const ARROW_BOOL = 6;
const ARROW_DECIMAL = 7;

const TRUSTED_CDN_PREFIX =
	"https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@";
const QUERY_TIMEOUT_MS = 15_000;

interface ArrowVectorLike {
	type: { typeId: number };
	nullCount: number;
	get(index: number): unknown;
	toArray(): ArrayLike<unknown>;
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

function assertTrustedBundleUrl(url: string | null | undefined, label: string): string {
	if (!url || !url.startsWith(TRUSTED_CDN_PREFIX)) {
		throw new Error(`Untrusted or missing DuckDB-Wasm ${label} URL.`);
	}
	return url;
}

async function resetEngine(engine?: DuckDBEngine): Promise<void> {
	enginePromise = null;
	if (engine) {
		await engine.db.terminate().catch(() => undefined);
	}
}

async function applySessionLockdown(conn: duckdb.AsyncDuckDBConnection): Promise<void> {
	const statements = [
		"SET enable_external_access = false",
		"SET autoinstall_known_extensions = false",
		"SET autoload_known_extensions = false",
		"SET lock_configuration = true",
	];
	for (const stmt of statements) {
		try {
			await conn.query(stmt);
		} catch {
			// Skip settings unsupported by this Wasm build.
		}
	}
}

async function initEngine(): Promise<DuckDBEngine> {
	const bundles = duckdb.getJsDelivrBundles();
	const bundle = await duckdb.selectBundle(bundles);
	const workerSrc = assertTrustedBundleUrl(bundle.mainWorker, "worker");
	const moduleSrc = assertTrustedBundleUrl(bundle.mainModule, "module");

	const workerBlob = new Blob([`importScripts(${JSON.stringify(workerSrc)});`], {
		type: "text/javascript",
	});
	const workerUrl = URL.createObjectURL(workerBlob);
	const worker = new Worker(workerUrl);

	const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
	let engine: DuckDBEngine | undefined;

	worker.onerror = () => {
		void resetEngine(engine);
	};

	try {
		await db.instantiate(moduleSrc, bundle.pthreadWorker);
		await db.open({
			allowUnsignedExtensions: false,
			opfs: { disabled: true },
		});
		const conn = await db.connect();
		await applySessionLockdown(conn);
		engine = { db, conn, initializedCartridges: new Set() };
		return engine;
	} catch (error) {
		await db.terminate().catch(() => undefined);
		throw error;
	} finally {
		URL.revokeObjectURL(workerUrl);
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

async function queryWithTimeout<T>(
	engine: DuckDBEngine,
	run: () => Promise<T>,
): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			run(),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					void resetEngine(engine);
					reject(
						new Error(
							`Query timed out after ${QUERY_TIMEOUT_MS / 1000}s and the worker was reset.`,
						),
					);
				}, QUERY_TIMEOUT_MS);
			}),
		]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

function extractColumn(vector: ArrowVectorLike, rowCount: number): TelemetryColumn {
	const typeId = vector.type?.typeId;

	if (typeId === ARROW_BOOL) {
		const out = new Float64Array(rowCount);
		for (let i = 0; i < rowCount; i++) {
			const val = vector.get(i);
			out[i] = val === null ? Number.NaN : val ? 1 : 0;
		}
		return out;
	}

	if (typeId === ARROW_INT || typeId === ARROW_FLOAT || typeId === ARROW_DECIMAL) {
		if (vector.nullCount === 0 && typeId !== ARROW_DECIMAL) {
			const raw = vector.toArray();
			if (raw instanceof Float64Array && raw.length === rowCount) {
				return raw;
			}
			if (
				(ArrayBuffer.isView(raw) || Array.isArray(raw)) &&
				raw.length === rowCount
			) {
				const out = new Float64Array(rowCount);
				for (let i = 0; i < rowCount; i++) {
					out[i] = Number(raw[i]);
				}
				return out;
			}
		}

		const out = new Float64Array(rowCount);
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

export async function ensureCartridgeInit(
	cartridgeId: string,
	initSql: string,
): Promise<void> {
	return serializeTask(async () => {
		const engine = await getDuckDBEngine();
		if (engine.initializedCartridges.has(cartridgeId)) return;
		await queryWithTimeout(engine, () => engine.conn.query(initSql));
		engine.initializedCartridges.add(cartridgeId);
	});
}

export async function runDuckDBQuery(sql: string): Promise<QueryResult> {
	return serializeTask(async () => {
		const engine = await getDuckDBEngine();
		const startedAt = performance.now();
		const table = await queryWithTimeout(engine, () => engine.conn.query(sql));
		const executionTimeMs = performance.now() - startedAt;

		const rowCount = table.numRows;
		const columns: string[] = [];
		const columnData: Record<string, TelemetryColumn> = {};
		const seen = new Map<string, number>();

		for (let i = 0; i < table.schema.fields.length; i++) {
			const base = table.schema.fields[i].name;
			const count = (seen.get(base) ?? 0) + 1;
			seen.set(base, count);
			const colName = count === 1 ? base : `${base}_${count}`;
			columns.push(colName);

			const vec = table.getChildAt(i) as ArrowVectorLike | null;
			columnData[colName] = vec
				? extractColumn(vec, rowCount)
				: new Float64Array(0);
		}

		return { columns, columnData, rowCount, executionTimeMs, sql };
	});
}

export async function runDuckDBExplain(
	sql: string,
): Promise<{ plan: string; executionTimeMs: number }> {
	const explainSql = prepareExplainSql(sql);
	return serializeTask(async () => {
		const engine = await getDuckDBEngine();
		const startedAt = performance.now();
		const table = await queryWithTimeout(engine, () =>
			engine.conn.query(explainSql),
		);
		const executionTimeMs = performance.now() - startedAt;

		const valueVec =
			table.getChild("explain_value") ?? table.getChildAt(table.numCols - 1);
		const lines: string[] = [];
		for (let i = 0; i < table.numRows; i++) {
			const val = valueVec?.get(i);
			if (val !== null && val !== undefined) lines.push(String(val));
		}

		return { plan: lines.join("\n"), executionTimeMs };
	});
}
