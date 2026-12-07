import { createContext, useContext } from "react";
import type { QueryResult } from "../types/telemetry";

export type EngineStatus = "loading" | "ready" | "error";

export interface DuckDBContextValue {
	status: EngineStatus;
	version: string | null;
	versionTimingMs: number | null;
	initError: string | null;
	ensureCartridgeInit: (cartridgeId: string, initSql: string) => Promise<void>;
	executeQuery: (sql: string) => Promise<QueryResult>;
	explainQuery: (
		sql: string,
	) => Promise<{ plan: string; executionTimeMs: number }>;
}

export const DuckDBContext = createContext<DuckDBContextValue | null>(null);

export function useDuckDB(): DuckDBContextValue {
	const ctx = useContext(DuckDBContext);
	if (!ctx) {
		throw new Error("useDuckDB must be used within a DuckDBProvider");
	}
	return ctx;
}
