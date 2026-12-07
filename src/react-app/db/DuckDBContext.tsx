import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
	getDuckDBEngine,
	runDuckDBExplain,
	runDuckDBQuery,
	runDuckDBStatement,
} from "./duckdb";
import { DuckDBContext, type EngineStatus } from "./useDuckDB";

export function DuckDBProvider({ children }: { children: ReactNode }) {
	const [status, setStatus] = useState<EngineStatus>("loading");
	const [version, setVersion] = useState<string | null>(null);
	const [versionTimingMs, setVersionTimingMs] = useState<number | null>(null);
	const [initError, setInitError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;

		async function boot() {
			try {
				await getDuckDBEngine();
				const res = await runDuckDBQuery("SELECT version() AS version");
				if (cancelled) return;
				const rawVersion = res.columnData.version?.[0];
				setVersion(rawVersion ? String(rawVersion) : "DuckDB-Wasm");
				setVersionTimingMs(res.executionTimeMs);
				setStatus("ready");
			} catch (err) {
				if (cancelled) return;
				setInitError(
					err instanceof Error ? err.message : "Failed to initialize DuckDB-Wasm",
				);
				setStatus("error");
			}
		}

		void boot();

		return () => {
			cancelled = true;
		};
	}, []);

	const executeQuery = useCallback((sql: string) => runDuckDBQuery(sql), []);
	const executeStatement = useCallback(
		(sql: string) => runDuckDBStatement(sql),
		[],
	);
	const explainQuery = useCallback(
		(sql: string) => runDuckDBExplain(sql),
		[],
	);

	return (
		<DuckDBContext.Provider
			value={{
				status,
				version,
				versionTimingMs,
				initError,
				executeQuery,
				executeStatement,
				explainQuery,
			}}
		>
			{children}
		</DuckDBContext.Provider>
	);
}
