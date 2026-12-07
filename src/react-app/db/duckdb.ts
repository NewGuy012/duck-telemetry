import * as duckdb from "@duckdb/duckdb-wasm";
import type { QueryResult, TelemetryColumn } from "../types/telemetry";
import {
	assertReadOnlyStatement,
	prepareExplainSql,
} from "../utils/sqlHighlight";

interface DuckDBEngine {
	db: duckdb.AsyncDuckDB;
	conn: duckdb.AsyncDuckDBConnection;
	initializedCartridges: Set<string>;
	promise: Promise<DuckDBEngine>;
}

// Arrow IPC physical type IDs (stable spec constants; avoids direct apache-arrow import).
const ARROW_INT = 2;
const ARROW_FLOAT = 3;
const ARROW_BOOL = 6;
const ARROW_DECIMAL = 7;

const TRUSTED_CDN_ORIGIN = "https://cdn.jsdelivr.net";
const TRUSTED_CDN_PATH_PREFIX = `/npm/@duckdb/duckdb-wasm@${duckdb.PACKAGE_VERSION}/dist/`;
const QUERY_TIMEOUT_MS = 15_000;
const MAX_RESULT_ROWS = 250_000;

interface ArrowVectorLike {
	type: { typeId: number; scale?: number };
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

export function assertTrustedBundleUrl(
	url: string | null | undefined,
	label: string,
): string {
	if (!url) {
		throw new Error(`Missing DuckDB-Wasm ${label} URL.`);
	}
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new Error(`Invalid DuckDB-Wasm ${label} URL.`);
	}
	if (
		parsed.origin !== TRUSTED_CDN_ORIGIN ||
		!parsed.pathname.startsWith(TRUSTED_CDN_PATH_PREFIX) ||
		url.includes("..") ||
		/%2e/i.test(parsed.pathname) ||
		parsed.search !== "" ||
		parsed.hash !== ""
	) {
		throw new Error(`Untrusted DuckDB-Wasm ${label} URL.`);
	}
	return parsed.href;
}

async function resetEngine(
	db: duckdb.AsyncDuckDB,
	expectedPromise?: Promise<DuckDBEngine>,
): Promise<void> {
	if (!expectedPromise || enginePromise === expectedPromise) {
		enginePromise = null;
	}
	await db.terminate().catch(() => undefined);
}

async function applySessionLockdown(
	conn: duckdb.AsyncDuckDBConnection,
): Promise<void> {
	await conn.query("SET enable_external_access = false");
	const optionalStatements = [
		"SET autoinstall_known_extensions = false",
		"SET autoload_known_extensions = false",
		"SET lock_configuration = true",
	];
	for (const stmt of optionalStatements) {
		try {
			await conn.query(stmt);
		} catch {
			// Skip optional settings unsupported by this Wasm build.
		}
	}
}

async function initEngine(
	getSelfPromise: () => Promise<DuckDBEngine>,
): Promise<DuckDBEngine> {
	const bundles = duckdb.getJsDelivrBundles();
	const bundle = await duckdb.selectBundle(bundles);
	const workerSrc = assertTrustedBundleUrl(bundle.mainWorker, "worker");
	const moduleSrc = assertTrustedBundleUrl(bundle.mainModule, "module");
	const pthreadSrc = bundle.pthreadWorker
		? assertTrustedBundleUrl(bundle.pthreadWorker, "pthread worker")
		: null;

	const workerBlob = new Blob(
		[`importScripts(${JSON.stringify(workerSrc)});`],
		{ type: "text/javascript" },
	);
	const workerUrl = URL.createObjectURL(workerBlob);
	const worker = new Worker(workerUrl);

	const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
	const onWorkerFault = () => {
		void resetEngine(db, getSelfPromise());
	};
	worker.addEventListener("error", onWorkerFault);
	worker.addEventListener("messageerror", onWorkerFault);

	try {
		await db.instantiate(moduleSrc, pthreadSrc);
		await db.open({
			allowUnsignedExtensions: false,
			opfs: { disabled: true },
		});
		const conn = await db.connect();
		await applySessionLockdown(conn);
		return {
			db,
			conn,
			initializedCartridges: new Set(),
			promise: getSelfPromise(),
		};
	} catch (error) {
		await db.terminate().catch(() => undefined);
		throw error;
	} finally {
		URL.revokeObjectURL(workerUrl);
	}
}

export function getDuckDBEngine(): Promise<DuckDBEngine> {
	if (!enginePromise) {
		const created: Promise<DuckDBEngine> = initEngine(() => created).catch(
			(err) => {
				if (enginePromise === created) enginePromise = null;
				throw err;
			},
		);
		enginePromise = created;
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
					void resetEngine(engine.db, engine.promise);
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

function decodeArrowDecimal(val: unknown, scale = 0): number {
	if (typeof val === "number") return val;
	if (typeof val === "bigint") return Number(val) / 10 ** scale;
	if (val instanceof Uint32Array && val.length > 0) {
		let acc = 0n;
		for (let i = val.length - 1; i >= 0; i--) {
			acc = (acc << 32n) | BigInt(val[i]);
		}
		if ((val[val.length - 1] & 0x80000000) !== 0) {
			acc -= 1n << BigInt(val.length * 32);
		}
		return Number(acc) / 10 ** scale;
	}
	return Number(val);
}

function formatArrowCell(val: unknown): string {
	if (val === null || val === undefined) return "";
	if (typeof val === "object") {
		try {
			return JSON.stringify(val, (_, v) => (typeof v === "bigint" ? v.toString() : v));
		} catch {
			return String(val);
		}
	}
	return String(val);
}

function extractColumn(
	vector: ArrowVectorLike,
	rowCount: number,
): TelemetryColumn {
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
			if (raw instanceof Float64Array && raw.length === rowCount) return raw;
			if ((ArrayBuffer.isView(raw) || Array.isArray(raw)) && raw.length === rowCount) {
				const out = new Float64Array(rowCount);
				for (let i = 0; i < rowCount; i++) out[i] = Number(raw[i]);
				return out;
			}
		}

		const scale = vector.type?.scale ?? 0;
		const out = new Float64Array(rowCount);
		for (let i = 0; i < rowCount; i++) {
			const val = vector.get(i);
			out[i] =
				val === null || val === undefined
					? Number.NaN
					: typeId === ARROW_DECIMAL
						? decodeArrowDecimal(val, scale)
						: Number(val);
		}
		return out;
	}

	const strings: string[] = new Array(rowCount);
	for (let i = 0; i < rowCount; i++) strings[i] = formatArrowCell(vector.get(i));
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
	const safeSql = assertReadOnlyStatement(sql);
	return serializeTask(async () => {
		const engine = await getDuckDBEngine();
		const startedAt = performance.now();
		const table = await queryWithTimeout(engine, () =>
			engine.conn.query(safeSql),
		);
		const executionTimeMs = performance.now() - startedAt;

		const rowCount = table.numRows;
		if (rowCount > MAX_RESULT_ROWS) {
			throw new Error(
				`Query returned ${rowCount.toLocaleString()} rows (limit ${MAX_RESULT_ROWS.toLocaleString()}). Add a LIMIT or aggregation.`,
			);
		}
		const columns: string[] = [];
		const columnData: Record<string, TelemetryColumn> = Object.create(null);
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

		return { columns, columnData, rowCount, executionTimeMs, sql: safeSql };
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
