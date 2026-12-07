import { useEffect, useState } from "react";
import type { EngineStatus } from "../types/telemetry";
import {
	ensureCartridgeInit,
	getDuckDBEngine,
	runDuckDBExplain,
	runDuckDBQuery,
} from "./duckdb";

export function useDuckDB() {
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
					err instanceof Error
						? err.message
						: "Failed to initialize DuckDB-Wasm",
				);
				setStatus("error");
			}
		}

		void boot();
		return () => {
			cancelled = true;
		};
	}, []);

	return {
		status,
		version,
		versionTimingMs,
		initError,
		ensureCartridgeInit,
		executeQuery: runDuckDBQuery,
		explainQuery: runDuckDBExplain,
	};
}
