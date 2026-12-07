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
	"SELECT FROM WHERE WITH AS JOIN ASOF LEFT RIGHT INNER OUTER CROSS ON USING AND OR NOT CASE WHEN THEN ELSE END OVER PARTITION BY ORDER GROUP HAVING QUALIFY WINDOW FILTER LIMIT OFFSET ROWS RANGE BETWEEN PRECEDING FOLLOWING UNBOUNDED CURRENT ROW ASC DESC CREATE REPLACE TABLE DISTINCT IN IS NULL TRUE FALSE UNION ALL CAST EXPLAIN ANALYZE DESCRIBE SHOW SUMMARIZE VALUES PIVOT UNPIVOT COLUMNS EXCLUDE".split(
		" ",
	),
);

const SQL_FUNCTIONS = new Set(
	"AVG SUM MIN MAX COUNT LAG LEAD ROW_NUMBER ROUND ABS FLOOR CEIL COALESCE NULLIF GREATEST LEAST POWER SQRT SIN COS EXP PI GENERATE_SERIES STDDEV QUANTILE_CONT APPROX_QUANTILE MEDIAN ARG_MAX ARG_MIN TIME_BUCKET REGR_SLOPE REGR_R2 CORR HISTOGRAM FIRST LAST VERSION".split(
		" ",
	),
);

const INNER_READ_ONLY_KEYWORDS = new Set(
	"SELECT WITH VALUES FROM TABLE DESCRIBE DESC SHOW SUMMARIZE PIVOT UNPIVOT".split(" "),
);

const SUMMARIZABLE_KEYWORDS = new Set(
	"SELECT WITH VALUES FROM TABLE PIVOT UNPIVOT".split(" "),
);

export const MAX_SQL_LENGTH = 32_768;

export const READ_ONLY_SQL_ERROR =
	"Custom SQL allows a single read-only query (SELECT, WITH, VALUES, PIVOT, EXPLAIN, DESCRIBE, SHOW, SUMMARIZE).";

const TOKEN_CLASSES: Record<SqlTokenType, string> = {
	keyword: "text-cyan-700 dark:text-cyan-300 font-medium",
	function: "text-indigo-700 dark:text-indigo-300",
	number: "text-amber-700 dark:text-amber-300",
	string: "text-emerald-700 dark:text-emerald-300",
	comment: "text-slate-500 italic",
	operator: "text-slate-400",
	plain: "text-slate-200",
};

const isWordStart = (ch: string) =>
	(ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_";
const isDigit = (ch: string) => ch >= "0" && ch <= "9";
const isWordChar = (ch: string) => isWordStart(ch) || isDigit(ch);
const isSpace = (ch: string) =>
	ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
const isOperator = (ch: string) => "(),.+-*/=<>!".includes(ch);

function matchDollarTagEnd(sql: string, start: number): number {
	let j = start + 1;
	if (j < sql.length && isWordStart(sql[j])) {
		j++;
		while (j < sql.length && isWordChar(sql[j])) j++;
	}
	return j < sql.length && sql[j] === "$" ? j + 1 : -1;
}

function scanSql(sql: string): { tokens: SqlToken[]; unterminated: boolean } {
	const tokens: SqlToken[] = [];
	const n = sql.length;
	let i = 0;
	let unterminated = false;

	while (i < n) {
		const ch = sql[i];

		if (isSpace(ch)) {
			const start = i++;
			while (i < n && isSpace(sql[i])) i++;
			tokens.push({ type: "plain", text: sql.slice(start, i) });
			continue;
		}

		if (ch === "-" && sql[i + 1] === "-") {
			const start = i;
			i += 2;
			while (i < n && sql[i] !== "\n") i++;
			tokens.push({ type: "comment", text: sql.slice(start, i) });
			continue;
		}

		if (ch === "/" && sql[i + 1] === "*") {
			const start = i;
			i += 2;
			let depth = 1;
			while (i < n && depth > 0) {
				if (sql[i] === "/" && sql[i + 1] === "*") {
					depth++;
					i += 2;
				} else if (sql[i] === "*" && sql[i + 1] === "/") {
					depth--;
					i += 2;
				} else {
					i++;
				}
			}
			if (depth > 0) unterminated = true;
			tokens.push({ type: "comment", text: sql.slice(start, i) });
			continue;
		}

		if (ch === "'" || ch === '"') {
			const start = i++;
			let closed = false;
			while (i < n) {
				if (sql[i] === ch) {
					if (sql[i + 1] === ch) {
						i += 2;
					} else {
						i++;
						closed = true;
						break;
					}
				} else {
					i++;
				}
			}
			if (!closed) unterminated = true;
			tokens.push({
				type: ch === "'" ? "string" : "plain",
				text: sql.slice(start, i),
			});
			continue;
		}

		if (ch === "$") {
			const tagEnd = matchDollarTagEnd(sql, i);
			if (tagEnd !== -1) {
				const tag = sql.slice(i, tagEnd);
				const closeIdx = sql.indexOf(tag, tagEnd);
				const end = closeIdx === -1 ? n : closeIdx + tag.length;
				if (closeIdx === -1) unterminated = true;
				tokens.push({ type: "string", text: sql.slice(i, end) });
				i = end;
				continue;
			}
		}

		if (isDigit(ch)) {
			const start = i++;
			while (i < n && isDigit(sql[i])) i++;
			if (sql[i] === "." && i + 1 < n && isDigit(sql[i + 1])) {
				i += 2;
				while (i < n && isDigit(sql[i])) i++;
			}
			tokens.push({ type: "number", text: sql.slice(start, i) });
			continue;
		}

		if (isWordStart(ch)) {
			const start = i++;
			while (i < n && isWordChar(sql[i])) i++;
			const text = sql.slice(start, i);
			const upper = text.toUpperCase();
			const type: SqlTokenType = SQL_KEYWORDS.has(upper)
				? "keyword"
				: SQL_FUNCTIONS.has(upper)
					? "function"
					: "plain";
			tokens.push({ type, text });
			continue;
		}

		if (ch === ";") {
			tokens.push({ type: "operator", text: ";" });
			i++;
			continue;
		}

		if (isOperator(ch)) {
			const start = i++;
			while (i < n && isOperator(sql[i])) i++;
			tokens.push({ type: "operator", text: sql.slice(start, i) });
			continue;
		}

		tokens.push({ type: "plain", text: ch });
		i++;
	}

	return { tokens, unterminated };
}

export function tokenizeSql(sql: string): SqlToken[] {
	return scanSql(sql).tokens;
}

export function getTokenClassName(type: SqlTokenType): string {
	return TOKEN_CLASSES[type];
}

function parseSingleReadOnly(sql: string): {
	cleaned: string;
	firstKeyword: string;
} {
	if (sql.length > MAX_SQL_LENGTH) {
		throw new Error(`SQL query exceeds ${MAX_SQL_LENGTH.toLocaleString()} character limit.`);
	}
	const { tokens, unterminated } = scanSql(sql);
	if (unterminated) {
		throw new Error("Unterminated SQL string or comment.");
	}

	const significant: SqlToken[] = [];
	let terminatorIdx = -1;

	for (let idx = 0; idx < tokens.length; idx++) {
		const tok = tokens[idx];
		if (tok.type === "comment" || (tok.type === "plain" && /^\s+$/.test(tok.text))) {
			continue;
		}
		if (tok.type === "operator" && tok.text === ";") {
			if (terminatorIdx === -1) terminatorIdx = idx;
			continue;
		}
		if (terminatorIdx !== -1) {
			throw new Error("Multiple SQL statements are not allowed.");
		}
		significant.push(tok);
	}

	if (significant.length === 0) {
		throw new Error("SQL query cannot be empty.");
	}

	let i = 0;
	while (i < significant.length && significant[i].text === "(") i++;
	const first = significant[i]?.text.toUpperCase();

	if (first === "EXPLAIN") {
		let j = i + 1;
		while (j < significant.length && significant[j].text === "(") j++;
		const inner = significant[j]?.text.toUpperCase();
		if (!inner || !INNER_READ_ONLY_KEYWORDS.has(inner)) {
			throw new Error(READ_ONLY_SQL_ERROR);
		}
	} else if (!first || !INNER_READ_ONLY_KEYWORDS.has(first)) {
		throw new Error(READ_ONLY_SQL_ERROR);
	}

	const endIdx = terminatorIdx === -1 ? tokens.length : terminatorIdx;
	const cleaned = tokens
		.slice(0, endIdx)
		.map((t) => t.text)
		.join("")
		.trim();
	return { cleaned, firstKeyword: first };
}

/** Validates a single read-only SQL query and strips trailing semicolons. */
export function assertReadOnlyStatement(sql: string): string {
	return parseSingleReadOnly(sql).cleaned;
}

/** Returns true iff `sql` is a single read-only statement. */
export function isReadOnlyStatement(sql: string): boolean {
	try {
		parseSingleReadOnly(sql);
		return true;
	} catch {
		return false;
	}
}

/** Validates a single read-only statement and prefixes EXPLAIN unless already present. */
export function prepareExplainSql(sql: string): string {
	const { cleaned, firstKeyword } = parseSingleReadOnly(sql);
	return firstKeyword === "EXPLAIN" ? cleaned : `EXPLAIN ${cleaned}`;
}

/** Returns the normalized leading SQL keyword for a validated read-only query. */
export function getStatementKind(sql: string): string {
	return parseSingleReadOnly(sql).firstKeyword;
}

/** Wraps a validated relational query in DuckDB SUMMARIZE. */
export function prepareSummarizeSql(sql: string): string {
	const { cleaned, firstKeyword } = parseSingleReadOnly(sql);
	if (!SUMMARIZABLE_KEYWORDS.has(firstKeyword)) {
		throw new Error("SUMMARIZE requires a SELECT, WITH, VALUES, TABLE, or PIVOT query.");
	}
	return `SUMMARIZE (${cleaned})`;
}
