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

const SQL_KEYWORDS = new Set(
	"SELECT FROM WHERE WITH AS JOIN ASOF LEFT RIGHT INNER OUTER CROSS ON AND OR NOT CASE WHEN THEN ELSE END OVER PARTITION BY ORDER GROUP HAVING LIMIT OFFSET ROWS RANGE BETWEEN PRECEDING FOLLOWING UNBOUNDED CURRENT ROW ASC DESC CREATE REPLACE TABLE DISTINCT IN IS NULL TRUE FALSE UNION ALL CAST EXPLAIN ANALYZE DESCRIBE SHOW SUMMARIZE VALUES".split(
		" ",
	),
);

const SQL_FUNCTIONS = new Set(
	"AVG SUM MIN MAX COUNT LAG LEAD ROW_NUMBER ROUND ABS FLOOR CEIL COALESCE NULLIF GREATEST LEAST POWER SQRT SIN COS EXP PI GENERATE_SERIES STDDEV QUANTILE_CONT VERSION".split(
		" ",
	),
);

const READ_ONLY_KEYWORDS = new Set(
	"SELECT WITH VALUES FROM TABLE EXPLAIN DESCRIBE DESC SHOW SUMMARIZE".split(
		" ",
	),
);

const TOKEN_CLASSES: Record<SqlTokenType, string> = {
	keyword: "text-cyan-700 dark:text-cyan-300 font-medium",
	function: "text-indigo-700 dark:text-indigo-300",
	number: "text-amber-700 dark:text-amber-300",
	string: "text-emerald-700 dark:text-emerald-300",
	comment: "text-slate-500 italic",
	operator: "text-slate-400",
	plain: "text-slate-200",
};

const TOKEN_REGEX =
	/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|;|[(),.+\-*/=<>!]+|\s+/g;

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
		} else if (text.startsWith('"') || /^\s+$/.test(text)) {
			tokens.push({ type: "plain", text });
		} else if (/^\d/.test(text)) {
			tokens.push({ type: "number", text });
		} else if (/^[A-Za-z_]/.test(text)) {
			const upper = text.toUpperCase();
			const type = SQL_KEYWORDS.has(upper)
				? "keyword"
				: SQL_FUNCTIONS.has(upper)
					? "function"
					: "plain";
			tokens.push({ type, text });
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
	return TOKEN_CLASSES[type];
}

function getSignificantTokens(sql: string): SqlToken[] {
	return tokenizeSql(sql).filter(
		(t) => t.type !== "comment" && !(t.type === "plain" && /^\s+$/.test(t.text)),
	);
}

/** Validates a single SQL statement and strips trailing semicolons. */
export function validateSingleStatement(sql: string): string {
	const tokens = getSignificantTokens(sql);
	if (tokens.length === 0) {
		throw new Error("SQL query cannot be empty.");
	}

	let sawTerminator = false;
	let hasCode = false;
	for (const tok of tokens) {
		if (tok.type === "operator" && tok.text === ";") {
			sawTerminator = true;
			continue;
		}
		if (sawTerminator) {
			throw new Error("Multiple SQL statements are not allowed.");
		}
		hasCode = true;
	}

	if (!hasCode) {
		throw new Error("SQL query cannot be empty.");
	}

	// Strip trailing semicolons and trailing comments/whitespace cleanly.
	const allTokens = tokenizeSql(sql);
	let end = allTokens.length;
	while (end > 0) {
		const t = allTokens[end - 1];
		if (
			(t.type === "plain" && /^\s+$/.test(t.text)) ||
			(t.type === "operator" && t.text === ";")
		) {
			end--;
		} else {
			break;
		}
	}
	return allTokens
		.slice(0, end)
		.map((t) => t.text)
		.join("")
		.trim();
}

/** Ensures Custom SQL is a single read-only query. */
export function isReadOnlyStatement(sql: string): boolean {
	try {
		validateSingleStatement(sql);
	} catch {
		return false;
	}
	const tokens = getSignificantTokens(sql);
	let i = 0;
	while (i < tokens.length && tokens[i].text === "(") i++;
	const first = tokens[i]?.text.toUpperCase();
	if (!first || !READ_ONLY_KEYWORDS.has(first)) return false;

	if (first === "EXPLAIN") {
		let j = i + 1;
		if (tokens[j]?.text.toUpperCase() === "ANALYZE") j++;
		while (j < tokens.length && tokens[j].text === "(") j++;
		const inner = tokens[j]?.text.toUpperCase();
		return Boolean(inner && READ_ONLY_KEYWORDS.has(inner));
	}

	return true;
}

/** Validates a single statement and prefixes EXPLAIN unless already present. */
export function prepareExplainSql(sql: string): string {
	const cleaned = validateSingleStatement(sql);
	const first = getSignificantTokens(cleaned)[0]?.text.toUpperCase();
	return first === "EXPLAIN" ? cleaned : `EXPLAIN ${cleaned}`;
}
