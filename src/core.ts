import { Parser } from 'node-sql-parser';
import { LocationRange } from 'node-sql-parser/types';

export interface SqlPatternConfig {
	name?: string;
	regex: string;
	captureGroup?: number;
	flags?: string;
}

export interface SqlRegion {
	name: string;
	start: number;
	end: number;
	text: string;
}

export interface SqlToken {
	start: number;
	length: number;
	type: SqlTokenType;
}

export interface SqlInlinerConfigShape {
	enabled: boolean;
	languages: string[];
	patterns: SqlPatternConfig[];
	formatterCommand: string;
	formatterArgs: string[];
	dialect: SqlDialect;
	highlightBackground: string | null;
	highlightBorder: string | null;
}

export type SqlDialect =
	| 'athena'
	| 'bigquery'
	| 'db2'
	| 'flinksql'
	| 'hive'
	| 'mariadb'
	| 'mysql'
	| 'postgresql'
	| 'redshift'
	| 'sqlite'
	| 'snowflake'
	| 'transactsql'
	| 'trino';

export type SqlTokenType = 'comment' | 'function' | 'keyword' | 'number' | 'operator' | 'property' | 'string' | 'type' | 'variable';

type SqlAstNode = Record<string, unknown> & {
	loc?: LocationRange;
	type?: string;
	table?: string | null;
	column?: string | { expr?: { value?: string } };
	name?: string | { name?: Array<{ value?: string }> };
	value?: unknown;
};

const sqlKeywords = [
	'add',
	'alter',
	'and',
	'as',
	'asc',
	'between',
	'by',
	'case',
	'create',
	'delete',
	'desc',
	'distinct',
	'drop',
	'else',
	'end',
	'exists',
	'from',
	'full',
	'group',
	'having',
	'in',
	'inner',
	'insert',
	'into',
	'is',
	'join',
	'left',
	'limit',
	'not',
	'null',
	'on',
	'or',
	'order',
	'outer',
	'right',
	'select',
	'set',
	'table',
	'then',
	'union',
	'update',
	'values',
	'when',
	'where',
	'with',
];

const parser = new Parser();

export const defaultPatterns: SqlPatternConfig[] = [
	{
		name: 'go const Query raw string',
		regex: '\\bconst\\s+\\w*Query\\s*=\\s*`([\\s\\S]*?)`',
		captureGroup: 1,
	},
	{
		name: 'sql tagged template',
		regex: '\\bsql\\s*`([\\s\\S]*?)`',
		captureGroup: 1,
	},
	{
		name: 'comment marked template',
		regex: '/\\*\\s*sql\\s*\\*/\\s*`([\\s\\S]*?)`',
		captureGroup: 1,
	},
	{
		name: 'comment marked string',
		regex: '/\\*\\s*sql\\s*\\*/\\s*([\'"])([\\s\\S]*?)\\1',
		captureGroup: 2,
	},
	{
		name: 'python sql comment triple quote',
		regex: '#\\s*sql\\s*\\r?\\n\\s*[rRuUfF]*([\'"]{3})([\\s\\S]*?)\\1',
		captureGroup: 2,
		flags: 'm',
	},
];

export const defaultConfig: SqlInlinerConfigShape = {
	enabled: true,
	languages: [
		'go',
		'python',
		'typescript',
		'typescriptreact',
		'javascript',
		'javascriptreact',
	],
	patterns: defaultPatterns,
	formatterCommand: 'sqruff',
	formatterArgs: [
		'fix',
		'--config',
		'${workspaceFolder}/.sqruff',
		'-',
	],
	dialect: 'postgresql',
	highlightBackground: null,
	highlightBorder: null,
};

export function findSqlRegions(text: string, patterns: SqlPatternConfig[]): SqlRegion[] {
	const regions: SqlRegion[] = [];

	for (const pattern of patterns) {
		const captureGroup = pattern.captureGroup ?? 1;
		const flags = ensureGlobalFlag(pattern.flags ?? '');
		let regex: RegExp;

		try {
			regex = new RegExp(pattern.regex, flags);
		} catch {
			continue;
		}

		let match: RegExpExecArray | null;
		while ((match = regex.exec(text)) !== null) {
			const capture = match[captureGroup];
			if (capture !== undefined) {
				const start = getCaptureStart(match, capture);
				if (start >= 0) {
					regions.push({
						name: pattern.name ?? pattern.regex,
						start,
						end: start + capture.length,
						text: capture,
					});
				}
			}

			if (match[0].length === 0) {
				regex.lastIndex += 1;
			}
		}
	}

	return regions.sort((left, right) => left.start - right.start || left.end - right.end);
}

export function tokenizeSql(sql: string, dialect: SqlDialect): SqlToken[] {
	const syntaxTokens = scanSqlSyntax(sql);

	try {
		const ast = parser.astify(sql, {
			database: toParserDialect(dialect),
			parseOptions: {
				includeLocations: true,
			},
		});
		return mergeTokens([
			...syntaxTokens,
			...tokensFromAst(sql, ast),
		]);
	} catch {
		return mergeTokens(scanSqlSyntax(sql, true));
	}
}

export function toParserDialect(dialect: SqlDialect): string {
	const dialects: Record<SqlDialect, string> = {
		athena: 'Athena',
		bigquery: 'BigQuery',
		db2: 'DB2',
		flinksql: 'FlinkSQL',
		hive: 'Hive',
		mariadb: 'MariaDB',
		mysql: 'MySQL',
		postgresql: 'Postgresql',
		redshift: 'Redshift',
		sqlite: 'SQLite',
		snowflake: 'Snowflake',
		transactsql: 'TransactSQL',
		trino: 'Trino',
	};

	return dialects[dialect];
}

function scanSqlSyntax(sql: string, includeIdentifiers = false): SqlToken[] {
	const tokens: SqlToken[] = [];
	const tokenPattern = /(--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:\\"|[^"])*"|\b\d+(?:\.\d+)?\b|[<>!=]=?|[(),.*;+/-]|\b[a-z_][a-z0-9_$]*\b)/gi;

	let match: RegExpExecArray | null;
	while ((match = tokenPattern.exec(sql)) !== null) {
		const value = match[0];
		const type = classifyToken(value, includeIdentifiers);
		if (!type) {
			continue;
		}

		tokens.push({
			start: match.index,
			length: value.length,
			type,
		});
	}

	return tokens;
}

function tokensFromAst(sql: string, ast: unknown): SqlToken[] {
	const tokens: SqlToken[] = [];
	const hints = createNameHints();

	walkAst(ast, (node) => {
		if (node.type === 'column_ref') {
			pushColumnToken(tokens, sql, node, hints);
			return;
		}

		if (node.type === 'aggr_func' || node.type === 'function') {
			pushFunctionToken(tokens, sql, node, hints);
			return;
		}

		if (typeof node.table === 'string' && node.table.length > 0) {
			hints.types.add(node.table.toLowerCase());
			pushNamedToken(tokens, sql, node.loc, node.table, 'type');
		}

		if (typeof node.value === 'number' && node.loc) {
			pushRangeToken(tokens, node.loc, 'number');
		}

		if (isStringLiteralNode(node) && node.loc) {
			pushRangeToken(tokens, node.loc, 'string');
		}
	});

	return [
		...tokens,
		...tokensFromNameHints(sql, hints),
	];
}

function walkAst(value: unknown, visitor: (node: SqlAstNode) => void, seen = new WeakSet<object>()) {
	if (!value || typeof value !== 'object' || seen.has(value)) {
		return;
	}

	seen.add(value);

	if (!Array.isArray(value)) {
		visitor(value as SqlAstNode);
	}

	for (const child of Object.values(value)) {
		if (child && typeof child === 'object') {
			walkAst(child, visitor, seen);
		}
	}
}

function pushColumnToken(tokens: SqlToken[], sql: string, node: SqlAstNode, hints: NameHints) {
	const column = getColumnName(node.column);
	if (!column) {
		return;
	}

	hints.properties.add(column.toLowerCase());
	pushNamedToken(tokens, sql, node.loc, column, column === '*' ? 'operator' : 'property');
}

function pushFunctionToken(tokens: SqlToken[], sql: string, node: SqlAstNode, hints: NameHints) {
	const name = getFunctionName(node.name);
	if (!name) {
		return;
	}

	hints.functions.add(name.toLowerCase());
	pushNamedToken(tokens, sql, node.loc, name, 'function');
}

interface NameHints {
	functions: Set<string>;
	properties: Set<string>;
	types: Set<string>;
}

function createNameHints(): NameHints {
	return {
		functions: new Set(),
		properties: new Set(),
		types: new Set(),
	};
}

function tokensFromNameHints(sql: string, hints: NameHints): SqlToken[] {
	const tokens: SqlToken[] = [];
	const ignoredRanges = scanSqlSyntax(sql)
		.filter((token) => token.type === 'comment' || token.type === 'string')
		.map((token) => [token.start, token.start + token.length]);
	const identifierPattern = /\b[a-z_][a-z0-9_$]*\b/gi;

	let match: RegExpExecArray | null;
	while ((match = identifierPattern.exec(sql)) !== null) {
		if (isInsideRanges(match.index, ignoredRanges)) {
			continue;
		}

		const value = match[0].toLowerCase();
		const type = getHintType(value, hints);
		if (!type) {
			continue;
		}

		tokens.push({
			start: match.index,
			length: match[0].length,
			type,
		});
	}

	return tokens;
}

function getHintType(value: string, hints: NameHints): SqlTokenType | undefined {
	if (hints.functions.has(value)) {
		return 'function';
	}

	if (hints.types.has(value)) {
		return 'type';
	}

	if (hints.properties.has(value)) {
		return 'property';
	}

	return undefined;
}

function isInsideRanges(offset: number, ranges: number[][]): boolean {
	return ranges.some(([start, end]) => start <= offset && offset < end);
}

function pushNamedToken(
	tokens: SqlToken[],
	sql: string,
	loc: LocationRange | undefined,
	name: string,
	type: SqlTokenType,
) {
	if (!loc) {
		return;
	}

	const locText = sql.slice(loc.start.offset, loc.end.offset);
	const indexInLoc = locText.toLowerCase().indexOf(name.toLowerCase());
	if (indexInLoc < 0) {
		return;
	}

	tokens.push({
		start: loc.start.offset + indexInLoc,
		length: name.length,
		type,
	});
}

function pushRangeToken(tokens: SqlToken[], loc: LocationRange, type: SqlTokenType) {
	tokens.push({
		start: loc.start.offset,
		length: loc.end.offset - loc.start.offset,
		type,
	});
}

function getColumnName(column: SqlAstNode['column']): string | undefined {
	if (typeof column === 'string') {
		return column;
	}

	return column?.expr?.value;
}

function getFunctionName(name: SqlAstNode['name']): string | undefined {
	if (typeof name === 'string') {
		return name;
	}

	return name?.name?.at(-1)?.value;
}

function isStringLiteralNode(node: SqlAstNode): boolean {
	return typeof node.type === 'string' && node.type.includes('quote_string');
}

function mergeTokens(tokens: SqlToken[]): SqlToken[] {
	const sorted = tokens
		.filter((token) => token.length > 0)
		.sort((left, right) => left.start - right.start || tokenPriority(right.type) - tokenPriority(left.type));
	const merged: SqlToken[] = [];

	for (const token of sorted) {
		const previous = merged.at(-1);
		if (previous && previous.start + previous.length > token.start) {
			continue;
		}

		merged.push(token);
	}

	return merged;
}

function tokenPriority(type: SqlTokenType): number {
	const priorities: Record<SqlTokenType, number> = {
		comment: 10,
		function: 8,
		keyword: 5,
		number: 7,
		operator: 4,
		property: 8,
		string: 9,
		type: 8,
		variable: 1,
	};

	return priorities[type];
}

function ensureGlobalFlag(flags: string): string {
	return flags.includes('g') ? flags : `${flags}g`;
}

function getCaptureStart(match: RegExpExecArray, capture: string): number {
	const indexInFullMatch = match[0].indexOf(capture);
	return indexInFullMatch >= 0 ? match.index + indexInFullMatch : -1;
}

function classifyToken(value: string, includeIdentifiers: boolean): SqlTokenType | undefined {
	if (value.startsWith('--') || value.startsWith('/*')) {
		return 'comment';
	}

	if (value.startsWith('\'') || value.startsWith('"')) {
		return 'string';
	}

	if (/^\d/.test(value)) {
		return 'number';
	}

	if (/^[<>!=(),.*;+/-]/.test(value)) {
		return 'operator';
	}

	if (sqlKeywords.includes(value.toLowerCase())) {
		return 'keyword';
	}

	return includeIdentifiers ? 'variable' : undefined;
}
