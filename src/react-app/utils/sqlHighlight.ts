export type SqlTokenType =
	| "keyword"
	| "function"
	| "number"
	| "string"
	| "comment"
	| "operator"
	| "plain";

export interface SqlToken {
	type: SqlTokenType;
	text: string;
}

const SQL_KEYWORDS = new Set([
	"SELECT",
	"FROM",
	"WHERE",
	"WITH",
	"AS",
	"JOIN",
	"ASOF",
	"LEFT",
	"RIGHT",
	"INNER",
	"OUTER",
	"CROSS",
	"ON",
	"AND",
	"OR",
	"NOT",
	"CASE",
	"WHEN",
	"THEN",
	"ELSE",
	"END",
	"OVER",
	"PARTITION",
	"BY",
	"ORDER",
	"GROUP",
	"HAVING",
	"LIMIT",
	"OFFSET",
	"ROWS",
	"RANGE",
	"BETWEEN",
	"PRECEDING",
	"FOLLOWING",
	"UNBOUNDED",
	"CURRENT",
	"ROW",
	"ASC",
	"DESC",
	"CREATE",
	"OR",
	"REPLACE",
	"TABLE",
	"DISTINCT",
	"IN",
	"IS",
	"NULL",
	"TRUE",
	"FALSE",
	"UNION",
	"ALL",
	"CAST",
	"EXPLAIN",
]);

const SQL_FUNCTIONS = new Set([
	"AVG",
	"SUM",
	"MIN",
	"MAX",
	"COUNT",
	"LAG",
	"LEAD",
	"ROW_NUMBER",
	"ROUND",
	"ABS",
	"FLOOR",
	"CEIL",
	"COALESCE",
	"NULLIF",
	"GREATEST",
	"LEAST",
	"POWER",
	"SQRT",
	"SIN",
	"COS",
	"PI",
	"GENERATE_SERIES",
	"STDDEV",
	"QUANTILE_CONT",
	"VERSION",
]);

const TOKEN_REGEX =
	/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|[(),.;+\-*/=<>!]+|\s+/g;

export function tokenizeSql(sql: string): SqlToken[] {
	const tokens: SqlToken[] = [];
	let lastIndex = 0;

	for (const match of sql.matchAll(TOKEN_REGEX)) {
		const idx = match.index ?? 0;
		if (idx > lastIndex) {
			tokens.push({ type: "plain", text: sql.slice(lastIndex, idx) });
		}

		const text = match[0];
		lastIndex = idx + text.length;

		if (text.startsWith("--") || text.startsWith("/*")) {
			tokens.push({ type: "comment", text });
		} else if (text.startsWith("'")) {
			tokens.push({ type: "string", text });
		} else if (/^\d/.test(text)) {
			tokens.push({ type: "number", text });
		} else if (/^[A-Za-z_]/.test(text)) {
			const upper = text.toUpperCase();
			if (SQL_KEYWORDS.has(upper)) {
				tokens.push({ type: "keyword", text });
			} else if (SQL_FUNCTIONS.has(upper)) {
				tokens.push({ type: "function", text });
			} else {
				tokens.push({ type: "plain", text });
			}
		} else if (/^\s+$/.test(text)) {
			tokens.push({ type: "plain", text });
		} else {
			tokens.push({ type: "operator", text });
		}
	}

	if (lastIndex < sql.length) {
		tokens.push({ type: "plain", text: sql.slice(lastIndex) });
	}

	return tokens;
}

export function getTokenClassName(type: SqlTokenType): string {
	switch (type) {
		case "keyword":
			return "text-cyan-700 dark:text-cyan-300 font-medium";
		case "function":
			return "text-indigo-700 dark:text-indigo-300";
		case "number":
			return "text-amber-700 dark:text-amber-300";
		case "string":
			return "text-emerald-700 dark:text-emerald-300";
		case "comment":
			return "text-slate-500 italic";
		case "operator":
			return "text-slate-400";
		default:
			return "text-slate-200";
	}
}
