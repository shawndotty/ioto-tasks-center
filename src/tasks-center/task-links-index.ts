/**
 * 任务链接浏览窗口的纯逻辑：vault 级反向索引、父任务解析、搜索过滤
 * （[[Plan-20261028-154638]] §3.2 / §3.3 / §3.6）。
 *
 * 🔴 本模块**不 import obsidian**（只 `import type`），标题解析器由调用方注入，
 *    这样环 / 同名 / 别名三种边界都能在单测里穷举。
 *
 * 为什么不复用 `buildDirectChildTasksByParentPath`：它的「同名取第一个」正是
 * 本次要修的歧义来源；照它的语义另写一份，列表渲染路径一行不动（零回归）。
 */

import type {
	TaskFileEntry,
	TaskLinkCategory,
	TaskLinkEntry,
	TaskLinksRoots,
	TaskLinksSnapshot,
} from './types';
import {
	compileSearchTokens,
	testMatch,
	tokenizeQuery,
	type CompiledSearchToken,
	type MatchOptions,
} from './search-highlight';
import { resolveTaskDisplayTitle } from './task-display-title';
import { isPathInsideRoot } from './task-path';

/**
 * 父任务候选解析器：`title` 已归一化（无 `|` / `#`），`sourcePath` 是任务本身路径。
 * 生产环境注入 `metadataCache.getFirstLinkpathDest` 的包装。
 */
export type TaskTitleResolver = (title: string, sourcePath: string) => string | null;

export interface TaskLinksIndex {
	childrenByParentPath: Map<string, TaskFileEntry[]>;
	parentPathByTaskPath: Map<string, string>;
	pathsByTitle: Map<string, string[]>;
	taskByPath: Map<string, TaskFileEntry>;
}

/** Tab 顺序的唯一来源（面板与计数都按它遍历）。 */
export const TASK_LINK_CATEGORIES: readonly TaskLinkCategory[] = [
	'subtask',
	'input',
	'output',
	'outcome',
	'other',
	// 外链不属于 vault 分类体系 → 永远排最后（[[Plan-20261102-113642]] §4.4）。
	'external',
];

export function getDirname(path: string): string {
	const index = path.lastIndexOf('/');
	return index < 0 ? '' : path.slice(0, index);
}

/**
 * 叶子文件夹名 = 目录路径的末段；文件在 vault 根时返回 `''`（无可显示信息）。
 * 纯字符串运算，md / pdf / png / canvas 一视同仁，不需要按类型分支
 * （[[Plan-20261029-095917]] §2.1）。
 */
export function getLeafFolderName(path: string): string {
	const dir = getDirname(path);
	if (!dir) {
		return '';
	}
	const index = dir.lastIndexOf('/');
	return index < 0 ? dir : dir.slice(index + 1);
}

export interface TaskLinkFolderView {
	/** `false` = 该分类整行不渲染（去重后只有一种取值，信息量为 0）。 */
	show: boolean;
	/** path → 叶子文件夹名；`''` 表示该条目没有可显示的文件夹。 */
	labels: Map<string, string>;
}

/**
 * 文件夹行显隐判定（[[Plan-20261029-095917]] §二）。
 * 调用方**必须**传未过滤的 `snapshot.sections[category]`，否则用户一打字行就跳。
 */
export function buildTaskLinkFolderView(
	entries: readonly TaskLinkEntry[],
): TaskLinkFolderView {
	const labels = new Map<string, string>();
	const distinct = new Set<string>();
	for (const entry of entries) {
		const label = getLeafFolderName(entry.path);
		labels.set(entry.path, label);
		if (label) {
			// 空标签不计入去重：否则「n 条同目录 + 1 个根文件」会把整行翻成显示，
			// 等于把本轮要消灭的重复又造回来（§2.3 边界 3）。
			distinct.add(label);
		}
	}
	return { show: distinct.size > 1, labels };
}

function comparePaths(left: string, right: string): number {
	return left.localeCompare(right, undefined, { numeric: true });
}

/**
 * 建索引。`tasks` 的**顺序即子任务顺序**（调用方先按列表 sortMode 排好）。
 *
 * 父任务解析优先级（三级，唯一实现在这里）：
 * 1. 注入的解析器命中且**落在任务集合内**（核心自带「就近优先」）；
 * 2. 同目录（= 同项目，任务文件的项目文件夹就是它的父目录）的候选首个；
 * 3. 全部候选按路径字典序取第一个（确定性，保证同名不会「看刷新顺序」）。
 */
export function buildTaskLinksIndex(
	tasks: readonly TaskFileEntry[],
	resolveTitle?: TaskTitleResolver,
): TaskLinksIndex {
	const taskByPath = new Map<string, TaskFileEntry>();
	const pathsByTitle = new Map<string, string[]>();

	for (const task of tasks) {
		if (taskByPath.has(task.path)) {
			continue;
		}

		taskByPath.set(task.path, task);
		const paths = pathsByTitle.get(task.title) ?? [];
		if (!paths.includes(task.path)) {
			paths.push(task.path);
		}
		pathsByTitle.set(task.title, paths);
	}

	// 先排好字典序：规则 3 直接取 [0]，不需要「先到先得」。
	for (const paths of pathsByTitle.values()) {
		paths.sort(comparePaths);
	}

	const parentPathByTaskPath = new Map<string, string>();
	for (const task of tasks) {
		for (const title of task.upTaskTitles) {
			const resolved = resolveOneParent(
				task.path,
				title,
				taskByPath,
				pathsByTitle,
				resolveTitle,
			);
			if (resolved && resolved !== task.path) {
				parentPathByTaskPath.set(task.path, resolved);
				break;
			}
		}
	}

	// 按 `tasks` 顺序 push → 子任务顺序 = 列表顺序。
	const childrenByParentPath = new Map<string, TaskFileEntry[]>();
	for (const task of tasks) {
		const parentPath = parentPathByTaskPath.get(task.path);
		if (!parentPath) {
			continue;
		}

		const children = childrenByParentPath.get(parentPath) ?? [];
		children.push(task);
		childrenByParentPath.set(parentPath, children);
	}

	return {
		childrenByParentPath,
		parentPathByTaskPath,
		pathsByTitle,
		taskByPath,
	};
}

function resolveOneParent(
	taskPath: string,
	title: string,
	taskByPath: ReadonlyMap<string, TaskFileEntry>,
	pathsByTitle: ReadonlyMap<string, string[]>,
	resolveTitle?: TaskTitleResolver,
): string | null {
	if (resolveTitle) {
		const resolved = resolveTitle(title, taskPath);
		if (resolved && taskByPath.has(resolved)) {
			return resolved;
		}
	}

	const candidates = pathsByTitle.get(title) ?? [];
	if (candidates.length === 0) {
		return null;
	}

	const sourceDir = getDirname(taskPath);
	const sameDirectory = candidates.find(
		(candidate) => getDirname(candidate) === sourceDir,
	);
	return sameDirectory ?? candidates[0] ?? null;
}

/**
 * 一个任务的全部可解析父级（`UpTask` 是数组）。用于面板的「父级任务」行：
 * 与列表层级只认第一个不同，这里把所有能解析的都展示出来。
 */
export function resolveTaskParentPaths(
	index: TaskLinksIndex,
	task: Pick<TaskFileEntry, 'path' | 'upTaskTitles'>,
	resolveTitle?: TaskTitleResolver,
): string[] {
	const parentPaths: string[] = [];
	for (const title of task.upTaskTitles) {
		const resolved = resolveOneParent(
			task.path,
			title,
			index.taskByPath,
			index.pathsByTitle,
			resolveTitle,
		);
		if (!resolved || resolved === task.path || parentPaths.includes(resolved)) {
			continue;
		}
		parentPaths.push(resolved);
	}

	return parentPaths;
}

/** 标题展示口径与 `IOTOTasksCenterView.getTaskDisplayTitle` 同源。 */
export function toTaskLinkEntry(
	task: Pick<TaskFileEntry, 'title' | 'path'> &
		Partial<Pick<TaskFileEntry, 'mtime' | 'ctime'>>,
	showProjectNameInTaskList: boolean,
	alias?: string,
): TaskLinkEntry {
	return {
		path: task.path,
		title: resolveTaskDisplayTitle(task, showProjectNameInTaskList),
		subPath: task.path.replace(/\.md$/i, ''),
		kind: 'task',
		...(alias ? { alias } : {}),
		...(typeof task.mtime === 'number' ? { mtime: task.mtime } : {}),
		...(typeof task.ctime === 'number' ? { ctime: task.ctime } : {}),
	};
}

/**
 * 「其他」= 出链 − 三个根（输入/输出/成果）− 排除集（自身 + 子任务）。
 *
 * 父任务**不排除**：它是 frontmatter 产生的真实出链，单开规则会造成不对称
 * （[[Research-20261029-054453]] 判定 1）。
 */
export function collectOtherOutlinkPaths(
	outlinkPaths: readonly string[],
	roots: TaskLinksRoots,
	excludedPaths: Iterable<string>,
): string[] {
	const excluded = new Set(excludedPaths);
	const seen = new Set<string>();
	const others: string[] = [];
	for (const path of outlinkPaths) {
		if (excluded.has(path) || seen.has(path)) {
			continue;
		}
		if (
			isPathInsideRoot(path, roots.inputRootPath) ||
			isPathInsideRoot(path, roots.outputRootPath) ||
			isPathInsideRoot(path, roots.outcomeRootPath)
		) {
			continue;
		}
		seen.add(path);
		others.push(path);
	}
	return others.sort(comparePaths);
}

export interface TaskLinksFilterResult {
	sections: Record<TaskLinkCategory, TaskLinkEntry[]>;
	counts: Record<TaskLinkCategory, number>;
}

/** 泛型分类过滤结果：键集合与传入的 `categories` 完全一致。 */
export interface LinkBrowserFilterResult<C extends string> {
	sections: Record<C, TaskLinkEntry[]>;
	counts: Record<C, number>;
}

/** 搜索范围：标题 / 正文 / 两者（默认，= 今天的语义）。 */
export type TaskLinksSearchScope = 'both' | 'title' | 'body';

export interface TaskLinksSearchOptions extends MatchOptions {
	/** 默认 `'both'`。 */
	scope?: TaskLinksSearchScope;
}

/**
 * 全局搜索过滤（对所有分类同时生效，[[Discuss-20261028-153402]] §3.3）。
 * 空词 = 原样返回；命中判据**只有** `findMatchRanges` 一处实现
 * （[[Plan-20261029-083909]] §一 不变量 2），范围 / 大小写 / 全词都由 options 决定。
 *
 * 多词 = **文档级 AND**（[[Plan-20261029-230738]] §一 决策 1）：空格拆词只在这一层做，
 * 每个词都要在允许范围内出现过才算命中。分词不放 `findMatchRanges` 里，Task View
 * 那条「整串字面」的语义才不会被动到。
 *
 * 泛型版本：分类集合由调用方注入，供项目笔记窗口的四分类复用；结果只含传入的键。
 */
export function filterLinkSections<C extends string>(
	sections: Partial<Record<C, TaskLinkEntry[]>>,
	categories: readonly C[],
	query: string,
	bodies: ReadonlyMap<string, string>,
	options: TaskLinksSearchOptions = {},
): LinkBrowserFilterResult<C> {
	// 不做大小写归一：大小写交给 `findMatchRanges` 的 `i` 标志，先小写会让 index 错位。
	// 分词也只做一次：每个分类、每个条目复用同一份词表与同一组已编译正则。
	const tokens = tokenizeQuery(query);
	const compiledTokens = compileSearchTokens(tokens, options);
	const filteredSections = {} as Record<C, TaskLinkEntry[]>;
	const counts = {} as Record<C, number>;

	for (const category of categories) {
		const entries = sections[category] ?? [];
		const matched =
			compiledTokens.length > 0
				? entries.filter((entry) =>
						matchesTaskLink(entry, compiledTokens, bodies, options),
					)
				: entries;
		filteredSections[category] = matched;
		counts[category] = matched.length;
	}

	return { sections: filteredSections, counts };
}

/** 任务链接窗口的默认 6 分类过滤（行为与返回值与旧实现一致）。 */
export function filterTaskLinks(
	snapshot: Pick<TaskLinksSnapshot, 'sections'>,
	query: string,
	bodies: ReadonlyMap<string, string>,
	options: TaskLinksSearchOptions = {},
): TaskLinksFilterResult {
	return filterLinkSections(
		snapshot.sections,
		TASK_LINK_CATEGORIES,
		query,
		bodies,
		options,
	);
}

/**
 * 单条目判定：对每个词求「标题里有没有 / 正文里有没有」，任一维度命中即该词通过；
 * 任一词两个维度都没有 → 立刻 `false`（短路），全部词通过 → `true`。
 *
 * `scope` 先收窄 haystack 再判：`title` 时正文不参与、`body` 时标题不参与
 * —— 与单词时代的范围语义完全一致。
 */
function matchesTaskLink(
	entry: TaskLinkEntry,
	compiledTokens: readonly CompiledSearchToken[],
	bodies: ReadonlyMap<string, string>,
	options: TaskLinksSearchOptions,
): boolean {
	if (compiledTokens.length === 0) {
		return false;
	}
	const scope = options.scope ?? 'both';
	// 正文只取一次：逐词再查 Map 属于纯浪费。
	const body = bodies.get(entry.path);
	for (const token of compiledTokens) {
		const inTitle = matchesTokenInMetadata(entry, token, scope);
		const inBody =
			scope !== 'title' && body !== undefined && testMatch(body, token);
		if (!inTitle && !inBody) {
			return false;
		}
	}
	return true;
}

/** 元数据（标题 / 别名 / 外链可见文本）是否命中单个词；`body` 范围恒 false。 */
function matchesTokenInMetadata(
	entry: TaskLinkEntry,
	token: CompiledSearchToken,
	scope: TaskLinksSearchOptions['scope'],
): boolean {
	if (scope === 'body') {
		return false;
	}
	if (testMatch(entry.title, token)) {
		return true;
	}
	if (entry.alias !== undefined && testMatch(entry.alias, token)) {
		return true;
	}
	if (entry.kind !== 'external') {
		return false;
	}
	// 外部条目没有正文，可见文字全在 title（链接文字 / URL）与 subtitle（域名 /
	// 文件名）上，两者都要可搜，否则「列表里看得见、搜索框搜不到」（§1.1 D6）。
	// 完整 URL 一并并入：它在 tooltip 里看得见，粘一段 URL 来搜是自然动作。
	const externalText = `${entry.subtitle ?? ''}\n${entry.path}`;
	return testMatch(externalText, token);
}

/**
 * 仅凭标题 / 别名 / 外链文本是否已满足全部词（不需要读正文）。
 * 供按需正文索引跳过「标题已命中」的条目，与 `matchesTaskLink` 共用同一判据。
 */
export function matchesEntryWithoutBody(
	entry: TaskLinkEntry,
	compiledTokens: readonly CompiledSearchToken[],
	options: TaskLinksSearchOptions = {},
): boolean {
	if (compiledTokens.length === 0) {
		return false;
	}
	const scope = options.scope ?? 'both';
	if (scope === 'body') {
		return false;
	}
	for (const token of compiledTokens) {
		if (!matchesTokenInMetadata(entry, token, scope)) {
			return false;
		}
	}
	return true;
}

/** 会被「放宽」的收窄维度（顺序即空态里的展示顺序）。 */
export type TaskLinkRelaxation = 'scope' | 'caseSensitive' | 'wholeWord';

export interface TaskLinkRelaxHint {
	relax: TaskLinkRelaxation;
	/** 放宽这一项后该分类会有的命中条数（恒 `> 0`）。 */
	count: number;
}

/** 单个维度的「归默认」补丁。 */
function relaxPatch(relax: TaskLinkRelaxation): TaskLinksSearchOptions {
	switch (relax) {
		case 'scope':
			return { scope: 'both' };
		case 'caseSensitive':
			return { caseSensitive: false };
		case 'wholeWord':
			return { wholeWord: false };
	}
}

/**
 * 空态归因（[[Plan-20261029-083909]] §三 S2）：对每个**当前生效的**收窄项单独放宽
 * 一次，返回能把该分类命中数抬到 `> 0` 的那些。
 *
 * 三个维度都是单调超集（放宽只会变多），所以「0 → N>0」可以确定性归因；
 * 至多 3 次过滤，且只应在「有词且当前分类 0 条」时调用。
 */
export function findRelaxHints(
	snapshot: Pick<TaskLinksSnapshot, 'sections'>,
	query: string,
	bodies: ReadonlyMap<string, string>,
	options: TaskLinksSearchOptions,
	category: TaskLinkCategory,
): TaskLinkRelaxHint[] {
	return findRelaxHintsForCategories(
		snapshot.sections,
		TASK_LINK_CATEGORIES,
		query,
		bodies,
		options,
		category,
	);
}

/** 泛型分类集合下的空态归因（项目笔记窗口复用）。 */
export function findRelaxHintsForCategories<C extends string>(
	sections: Partial<Record<C, TaskLinkEntry[]>>,
	categories: readonly C[],
	query: string,
	bodies: ReadonlyMap<string, string>,
	options: TaskLinksSearchOptions,
	category: C,
): TaskLinkRelaxHint[] {
	const active: TaskLinkRelaxation[] = [];
	if ((options.scope ?? 'both') !== 'both') {
		active.push('scope');
	}
	if (options.caseSensitive) {
		active.push('caseSensitive');
	}
	if (options.wholeWord) {
		active.push('wholeWord');
	}

	const hints: TaskLinkRelaxHint[] = [];
	for (const relax of active) {
		const relaxed = { ...options, ...relaxPatch(relax) };
		const count =
			filterLinkSections(sections, categories, query, bodies, relaxed).counts[
				category
			] ?? 0;
		if (count > 0) {
			hints.push({ relax, count });
		}
	}
	return hints;
}
