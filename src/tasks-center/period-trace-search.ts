/**
 * 项目轨迹（时段轨迹）L2 / L3 搜索过滤纯逻辑（[[Plan-20261226-224801]] §2.1）。
 *
 * 零 `obsidian` / 零 DOM：只复用 `search-highlight.ts` 的「空格分词 + 词间 AND +
 * 默认忽略大小写、非全词、字面匹配」口径，可被 jiti 直接导入单测。
 *
 * - 任务：每个词都要在标题或正文中命中（词间 AND、字段间 OR）；
 * - 关联：每个词都要在标题、别名或正文中命中；
 * - 正文由调用方通过 `getBody` 按需提供（未缓存 / 非 Markdown 返回 `undefined`）。
 */

import {
	compileSearchTokens,
	findMatchRanges,
	testMatch,
	tokenizeQuery,
	type CompiledSearchToken,
	type MatchOptions,
} from './search-highlight';
import type {
	PeriodTraceCategory,
	PeriodTraceLink,
	PeriodTraceTaskNode,
} from './period-trace-model';

/** 正文查询回调：未缓存 / 非 Markdown 返回 undefined。 */
export type PeriodTraceBodyLookup = (path: string) => string | undefined;

export interface PeriodTraceSearchResult<T> {
	items: T[];
	matched: number;
	total: number;
}

export interface PeriodTraceLinkTabCounts {
	counts: Record<PeriodTraceCategory, number>;
	/** 每个分类是否有正文仍未索引（有查询时才可能为 true）。 */
	pendingBody: Record<PeriodTraceCategory, boolean>;
}

const PERIOD_TRACE_CATEGORY_LIST: readonly PeriodTraceCategory[] = [
	'input',
	'output',
	'outcome',
	'other',
];

/** 是否有可生效的查询词（纯空白视为无查询）。 */
export function hasPeriodTraceQuery(query: string): boolean {
	return tokenizeQuery(query).length > 0;
}

/** 按约定：`toLowerCase().endsWith('.md')` 判 Markdown，不读元数据。 */
function isMarkdownPath(path: string): boolean {
	return path.toLowerCase().endsWith('.md');
}

/** 任务标题是否已单独满足全部词（与正文无关）。 */
export function matchesPeriodTraceTaskWithoutBody(
	task: PeriodTraceTaskNode,
	compiledTokens: readonly CompiledSearchToken[],
): boolean {
	for (const token of compiledTokens) {
		if (!testMatch(task.title, token)) return false;
	}
	return true;
}

/** 关联标题 + 别名是否已单独满足全部词（与正文无关）。 */
export function matchesPeriodTraceLinkWithoutBody(
	link: PeriodTraceLink,
	compiledTokens: readonly CompiledSearchToken[],
): boolean {
	const alias = link.alias ?? '';
	for (const token of compiledTokens) {
		if (!testMatch(link.title, token) && !testMatch(alias, token)) {
			return false;
		}
	}
	return true;
}

function matchesTask(
	task: PeriodTraceTaskNode,
	body: string | undefined,
	compiledTokens: readonly CompiledSearchToken[],
): boolean {
	for (const token of compiledTokens) {
		if (testMatch(task.title, token)) continue;
		if (body !== undefined && testMatch(body, token)) continue;
		return false;
	}
	return true;
}

function matchesLink(
	link: PeriodTraceLink,
	body: string | undefined,
	compiledTokens: readonly CompiledSearchToken[],
): boolean {
	const alias = link.alias ?? '';
	for (const token of compiledTokens) {
		if (testMatch(link.title, token)) continue;
		if (alias.length > 0 && testMatch(alias, token)) continue;
		if (body !== undefined && testMatch(body, token)) continue;
		return false;
	}
	return true;
}

export function filterPeriodTraceTasks(
	tasks: readonly PeriodTraceTaskNode[],
	getBody: PeriodTraceBodyLookup,
	query: string,
	options: MatchOptions = {},
): PeriodTraceSearchResult<PeriodTraceTaskNode> {
	const total = tasks.length;
	const tokens = tokenizeQuery(query);
	if (tokens.length === 0) {
		return { items: [...tasks], matched: total, total };
	}
	const compiled = compileSearchTokens(tokens, options);
	const items = tasks.filter((task) =>
		matchesTask(task, getBody(task.path), compiled),
	);
	return { items, matched: items.length, total };
}

export function filterPeriodTraceLinks(
	links: readonly PeriodTraceLink[],
	getBody: PeriodTraceBodyLookup,
	query: string,
	options: MatchOptions = {},
): PeriodTraceSearchResult<PeriodTraceLink> {
	const total = links.length;
	const tokens = tokenizeQuery(query);
	if (tokens.length === 0) {
		return { items: [...links], matched: total, total };
	}
	const compiled = compileSearchTokens(tokens, options);
	const items = links.filter((link) =>
		matchesLink(link, getBody(link.path), compiled),
	);
	return { items, matched: items.length, total };
}

export function countPeriodTraceLinkMatches(
	task: PeriodTraceTaskNode,
	getBody: PeriodTraceBodyLookup,
	query: string,
	options: MatchOptions = {},
): PeriodTraceLinkTabCounts {
	const tokens = tokenizeQuery(query);
	const counts = {} as Record<PeriodTraceCategory, number>;
	const pendingBody = {} as Record<PeriodTraceCategory, boolean>;
	if (tokens.length === 0) {
		for (const category of PERIOD_TRACE_CATEGORY_LIST) {
			counts[category] = task.links[category].length;
			pendingBody[category] = false;
		}
		return { counts, pendingBody };
	}
	const compiled = compileSearchTokens(tokens, options);
	for (const category of PERIOD_TRACE_CATEGORY_LIST) {
		let count = 0;
		let pending = false;
		for (const link of task.links[category]) {
			const body = getBody(link.path);
			if (matchesLink(link, body, compiled)) {
				count += 1;
				continue;
			}
			if (
				body === undefined &&
				isMarkdownPath(link.path) &&
				!matchesPeriodTraceLinkWithoutBody(link, compiled)
			) {
				pending = true;
			}
		}
		counts[category] = count;
		pendingBody[category] = pending;
	}
	return { counts, pendingBody };
}

export function collectPeriodTraceTaskBodyCandidates(
	tasks: readonly PeriodTraceTaskNode[],
	getBody: PeriodTraceBodyLookup,
	query: string,
	options: MatchOptions = {},
): string[] {
	const tokens = tokenizeQuery(query);
	if (tokens.length === 0) return [];
	const compiled = compileSearchTokens(tokens, options);
	const out: string[] = [];
	const seen = new Set<string>();
	for (const task of tasks) {
		const path = task.path;
		if (!isMarkdownPath(path) || seen.has(path)) continue;
		if (getBody(path) !== undefined) continue;
		if (matchesPeriodTraceTaskWithoutBody(task, compiled)) continue;
		seen.add(path);
		out.push(path);
	}
	return out;
}

export function collectPeriodTraceLinkBodyCandidates(
	links: readonly PeriodTraceLink[],
	getBody: PeriodTraceBodyLookup,
	query: string,
	options: MatchOptions = {},
): string[] {
	const tokens = tokenizeQuery(query);
	if (tokens.length === 0) return [];
	const compiled = compileSearchTokens(tokens, options);
	const out: string[] = [];
	const seen = new Set<string>();
	for (const link of links) {
		const path = link.path;
		if (!isMarkdownPath(path) || seen.has(path)) continue;
		if (getBody(path) !== undefined) continue;
		if (matchesPeriodTraceLinkWithoutBody(link, compiled)) continue;
		seen.add(path);
		out.push(path);
	}
	return out;
}

/**
 * 取首个命中行的单行片段：以该行最早命中区间为中心左右各扩 `radius` 字符，
 * 截断处加 `…`，行内空白折叠为单个空格。无命中返回 `null`。
 * 高亮由渲染层对返回文本再调 `applySearchHighlight` 完成，这里不插标记。
 */
export function extractPeriodTraceSnippet(
	body: string,
	tokens: readonly string[],
	radius = 40,
): string | null {
	const words = tokens.filter((token) => token.length > 0);
	if (words.length === 0 || body.length === 0) return null;
	const lines = body.split(/\r?\n/);
	for (const line of lines) {
		if (line.length === 0) continue;
		const ranges = findMatchRanges(line, words);
		if (ranges.length === 0) continue;
		const first = ranges[0] as { start: number; end: number };
		const start = Math.max(0, first.start - radius);
		const end = Math.min(line.length, first.end + radius);
		let text = line.slice(start, end);
		if (start > 0) text = `…${text}`;
		if (end < line.length) text = `${text}…`;
		const collapsed = text.replace(/\s+/g, ' ').trim();
		return collapsed.length > 0 ? collapsed : null;
	}
	return null;
}
