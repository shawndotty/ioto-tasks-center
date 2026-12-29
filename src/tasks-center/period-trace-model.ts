/**
 * 「时段轨迹」视图的纯数据模型（[[Plan-20261225-223738]] §3.1）。
 *
 * 并集口径：任务文件命中（按当前时间字段）∪ 其四类关联命中；
 * 关联默认只显示时段内，展开后再显示时段外。零 DOM、零 `obsidian` 值导入，
 * 供 jiti 单测直接导入。
 */

import { collectOtherOutlinkPaths } from './task-links-index';
import { isPathInsideRoot } from './task-path';
import {
	decodeQuadrantTimeFilter,
	encodeQuadrantTimeFilter,
	isTaskInTimeBounds,
	resolveTaskTimeBounds,
	type QuadrantTimeFilter,
	type QuadrantTimePreset,
	type TaskTimeBounds,
	type TaskTimeField,
} from './task-time-range';
import {
	groupTaskOutlinksByRootPaths,
	type TaskOutlinkCountRoots,
} from './task-outlink-counts';

export type PeriodTracePreset =
	| 'updated-today'
	| 'updated-calendar-week'
	| 'updated-two-weeks'
	| 'updated-month';

export const PERIOD_TRACE_PRESET_KEYS: readonly PeriodTracePreset[] = [
	'updated-today',
	'updated-calendar-week',
	'updated-two-weeks',
	'updated-month',
];

export type PeriodTraceFilter =
	| { kind: 'preset'; value: PeriodTracePreset; field?: TaskTimeField }
	| { kind: 'custom'; field: TaskTimeField; start: string; end: string };

export const DEFAULT_PERIOD_TRACE_PRESET: PeriodTracePreset =
	'updated-two-weeks';

export const DEFAULT_PERIOD_TRACE_FILTER: PeriodTraceFilter = {
	kind: 'preset',
	value: DEFAULT_PERIOD_TRACE_PRESET,
};

export type PeriodTraceCategory = 'input' | 'output' | 'outcome' | 'other';

export const PERIOD_TRACE_CATEGORIES: readonly PeriodTraceCategory[] = [
	'input',
	'output',
	'outcome',
	'other',
];

export interface PeriodTraceRoots extends TaskOutlinkCountRoots {
	tasksRootPath: string;
}

export interface PeriodTraceLink {
	path: string;
	title: string;
	alias?: string;
	subPath: string;
	mtime: number;
	ctime: number;
	kind: 'task' | 'note';
	inBounds: boolean;
}

export interface PeriodTraceTaskNode {
	path: string;
	title: string;
	projectName: string;
	taskType?: string;
	ctime: number;
	mtime: number;
	taskInBounds: boolean;
	/** 四类均已按路径去重并排序；含 inBounds 标记 */
	links: Record<PeriodTraceCategory, PeriodTraceLink[]>;
	/** 时段内命中数（四类合计） */
	inBoundsCount: number;
	/** 时段外总数（节尾「另有 N 篇时段外关联」） */
	outOfBoundsCount: number;
	/** 按 bounds.field 收敛后的最近活动时间（供排序与小标 tooltip） */
	lastActivityMs: number;
}

export interface PeriodTraceProjectNode {
	name: string;
	tasks: PeriodTraceTaskNode[];
	/** 项目全部任务文件数（可见且非隐藏，过滤前统计，跨时间范围稳定） */
	totalTaskCount: number;
	inBoundsTaskCount: number;
	inBoundsLinkCount: number;
	lastActivityMs: number;
}

export interface PeriodTraceSnapshot {
	bounds: TaskTimeBounds;
	field: TaskTimeField;
	projects: PeriodTraceProjectNode[];
	summary: {
		projectCount: number;
		taskCount: number;
		input: number;
		output: number;
		outcome: number;
		other: number;
		linkCount: number;
		/** 时段内关联按路径去重后的总篇数（与累加 linkCount 分离） */
		distinctLinkCount: number;
	};
}

/** 三级卡片下钻状态：L1 项目卡片墙 → L2 单项目 → L3 单任务。 */
export type PeriodTraceDrill =
	| { level: 'projects' }
	| { level: 'project'; project: string }
	| { level: 'task'; project: string; task: string };

/** L1 项目卡摘要：任务数按时段内任务计，四类计数按路径跨任务去重。 */
export interface PeriodTraceProjectCard {
	name: string;
	/** 参与本次统计的任务文件并集数（旧口径，保留兼容） */
	taskCount: number;
	/** 项目全部任务文件数（卡片右上角展示口径） */
	totalTaskCount: number;
	inBoundsTaskCount: number;
	lastActivityMs: number;
	categoryCounts: Record<PeriodTraceCategory, number>;
}

export interface PeriodTraceNoteMeta {
	path: string;
	title: string;
	alias?: string;
	subPath?: string;
	mtime: number;
	ctime: number;
	kind: 'task' | 'note';
}

export interface PeriodTraceTaskMeta {
	path: string;
	title: string;
	projectName: string;
	taskType?: string;
	ctime: number;
	mtime: number;
}

export interface PeriodTraceSnapshotInput {
	bounds: TaskTimeBounds;
	/** 可见项目名（已排除隐藏项目） */
	projects: readonly string[];
	/** 可见项目下的任务元数据 */
	tasks: readonly PeriodTraceTaskMeta[];
	/** 任务路径 → resolvedLinks */
	resolvedLinks: Readonly<
		Record<string, Record<string, number> | null | undefined>
	>;
	/** 关联笔记路径 → 元数据 */
	notes: Readonly<Record<string, PeriodTraceNoteMeta>>;
	roots: PeriodTraceRoots;
	hiddenProjectNames?: readonly string[];
}

const PRESET_KEYS: ReadonlySet<string> = new Set(PERIOD_TRACE_PRESET_KEYS);
const HIDDEN_PROJECTS_DEFAULT: readonly string[] = [];

function toQuadrantPresetKey(
	value: PeriodTracePreset,
	field?: TaskTimeField,
): QuadrantTimePreset {
	const mapped =
		field === 'created' ? value.replace(/^updated-/, 'created-') : value;
	return mapped as QuadrantTimePreset;
}

export function applyPeriodTraceField(
	filter: PeriodTraceFilter,
	field: TaskTimeField,
): PeriodTraceFilter {
	if (filter.kind === 'custom') return { ...filter, field };
	return field === 'created'
		? { kind: 'preset', value: filter.value, field: 'created' }
		: { kind: 'preset', value: filter.value };
}

function toQuadrantFilter(filter: PeriodTraceFilter): QuadrantTimeFilter {
	return filter.kind === 'preset'
		? { kind: 'preset', value: toQuadrantPresetKey(filter.value, filter.field) }
		: {
				kind: 'custom',
				field: filter.field,
				start: filter.start,
				end: filter.end,
		  };
}

export function encodePeriodTraceFilter(filter: PeriodTraceFilter): string {
	return encodeQuadrantTimeFilter(toQuadrantFilter(filter));
}

/** 脏值一律回落「最近两周」预设，不抛错。 */
export function decodePeriodTraceFilter(value: unknown): PeriodTraceFilter {
	const decoded = decodeQuadrantTimeFilter(value);
	if (decoded.kind === 'preset') {
		if (PRESET_KEYS.has(decoded.value)) {
			return { kind: 'preset', value: decoded.value as PeriodTracePreset };
		}
		if (decoded.value.startsWith('created-')) {
			const mapped = `updated-${decoded.value.slice('created-'.length)}`;
			if (PRESET_KEYS.has(mapped)) {
				return {
					kind: 'preset',
					value: mapped as PeriodTracePreset,
					field: 'created',
				};
			}
		}
	}
	if (
		decoded.kind === 'custom' &&
		((decoded.start ?? '').trim().length > 0 ||
			(decoded.end ?? '').trim().length > 0)
	) {
		return {
			kind: 'custom',
			field: decoded.field,
			start: (decoded.start ?? '').trim(),
			end: (decoded.end ?? '').trim(),
		};
	}
	return { ...DEFAULT_PERIOD_TRACE_FILTER };
}

/** 视图不接受全时间；自定义双端为空时回落「最近两周」边界。 */
export function resolvePeriodTraceBounds(
	filter: PeriodTraceFilter,
	nowMs: number,
): TaskTimeBounds {
	const resolved = resolveTaskTimeBounds(toQuadrantFilter(filter), nowMs);
	if (resolved) return resolved;
	const fallback = resolveTaskTimeBounds(
		{ kind: 'preset', value: DEFAULT_PERIOD_TRACE_PRESET },
		nowMs,
	);
	if (!fallback) throw new Error('period trace fallback bounds missing');
	return fallback;
}

function comparePaths(left: string, right: string): number {
	return left.localeCompare(right, undefined, { numeric: true });
}

function compareByTimeDesc(
	left: { mtime: number; path: string },
	right: { mtime: number; path: string },
): number {
	return right.mtime - left.mtime || comparePaths(left.path, right.path);
}

function isLinkInBounds(
	link: Pick<PeriodTraceNoteMeta, 'ctime' | 'mtime'>,
	bounds: TaskTimeBounds,
): boolean {
	return isTaskInTimeBounds(link, bounds);
}

/**
 * 按 source path 剔除 frontmatter 技术出链（如 `iotoTemplate`）。
 * 只复制映射、绝不修改入参对象：`metadataCache.resolvedLinks` 是共享缓存。
 */
export function excludeTechnicalOutlinks(
	resolvedLinks: Readonly<
		Record<string, Record<string, number> | null | undefined>
	>,
	excludedBySource: Readonly<Record<string, readonly string[]>>,
): Record<string, Record<string, number>> {
	const result: Record<string, Record<string, number>> = {};
	for (const [source, targets] of Object.entries(resolvedLinks)) {
		if (!targets) continue;
		const excluded = new Set(excludedBySource[source] ?? []);
		const filtered: Record<string, number> = {};
		let kept = 0;
		for (const [dest, count] of Object.entries(targets)) {
			if (excluded.has(dest)) continue;
			filtered[dest] = count;
			kept += 1;
		}
		if (kept > 0) result[source] = filtered;
	}
	return result;
}

/** 只取 bounds.field 对应的时间，彻底去掉 mtime/ctime 混用。 */
export function timeByField(
	item: { mtime: number; ctime: number },
	field: TaskTimeField,
): number {
	return field === 'created' ? item.ctime : item.mtime;
}

/** 任务级最近活动：任务自身命中 + 非 other 类时段内命中，兜底 other 与任务自身。 */
function computeTaskActivityMs(
	task: PeriodTraceTaskNode,
	field: TaskTimeField,
): number {
	let activity = task.taskInBounds ? timeByField(task, field) : 0;
	for (const category of PERIOD_TRACE_CATEGORIES) {
		if (category === 'other') continue;
		for (const link of task.links[category]) {
			if (link.inBounds) {
				activity = Math.max(activity, timeByField(link, field));
			}
		}
	}
	if (activity > 0) return activity;
	for (const link of task.links.other) {
		if (link.inBounds) {
			activity = Math.max(activity, timeByField(link, field));
		}
	}
	return activity;
}

/** 项目级最近活动：先按主口径取所有任务最大值，再依次按 other 关联、保留任务自身兜底。 */
function computeProjectActivityMs(
	tasks: readonly PeriodTraceTaskNode[],
	field: TaskTimeField,
): number {
	let activity = 0;
	for (const task of tasks) {
		activity = Math.max(activity, computeTaskActivityMs(task, field));
	}
	if (activity > 0) return activity;
	for (const task of tasks) {
		activity = Math.max(activity, timeByField(task, field));
	}
	return activity;
}

/** 按最近活动时间降序 → 任务自身是否命中降序 → 路径升序。 */
export function compareByActivityDesc(
	left: Pick<PeriodTraceTaskNode, 'lastActivityMs' | 'taskInBounds' | 'path'>,
	right: Pick<PeriodTraceTaskNode, 'lastActivityMs' | 'taskInBounds' | 'path'>,
): number {
	return (
		right.lastActivityMs - left.lastActivityMs ||
		Number(right.taskInBounds) - Number(left.taskInBounds) ||
		comparePaths(left.path, right.path)
	);
}

/** 跨任务按路径收集时段内关联（四类合计去重）。 */
export function collectInBoundsLinkPaths(
	project: Pick<PeriodTraceProjectNode, 'tasks'>,
): Set<string> {
	const seen = new Set<string>();
	for (const task of project.tasks) {
		for (const category of PERIOD_TRACE_CATEGORIES) {
			for (const link of task.links[category]) {
				if (link.inBounds) seen.add(link.path);
			}
		}
	}
	return seen;
}

/**
 * 正向出链分成四类：「其他」排除 `tasksRootPath` 内条目（含 UpTask / 关联任务）；
 * 同一路径只归入一个分类，四路各自按路径排序。
 */
export function classifyOutlinkPaths(
	resolvedLinksForSource: Record<string, number> | null | undefined,
	roots: PeriodTraceRoots,
): Record<PeriodTraceCategory, string[]> {
	const grouped = groupTaskOutlinksByRootPaths(resolvedLinksForSource, roots);
	const otherAll = collectOtherOutlinkPaths(
		Object.keys(resolvedLinksForSource ?? {}),
		roots,
		[],
	);
	const other = otherAll.filter(
		(path) => !isPathInsideRoot(path, roots.tasksRootPath),
	);

	const seen = new Set<string>();
	const result: Record<PeriodTraceCategory, string[]> = {
		input: [],
		output: [],
		outcome: [],
		other: [],
	};
	for (const category of PERIOD_TRACE_CATEGORIES) {
		const paths = category === 'other' ? other : grouped[category];
		for (const path of paths) {
			if (seen.has(path)) continue;
			seen.add(path);
			result[category].push(path);
		}
		result[category].sort(comparePaths);
	}
	return result;
}

function toLink(
	path: string,
	notes: Readonly<Record<string, PeriodTraceNoteMeta>>,
	bounds: TaskTimeBounds,
	tasksRootPath: string,
): PeriodTraceLink {
	const meta = notes[path];
	const slash = path.lastIndexOf('/');
	const basename = slash < 0 ? path : path.slice(slash + 1);
	const title = meta?.title ?? basename.replace(/\.md$/i, '');
	const subPath = meta?.subPath ?? path.replace(/\.md$/i, '');
	return {
		path,
		title,
		...(meta?.alias ? { alias: meta.alias } : {}),
		subPath,
		mtime: meta?.mtime ?? 0,
		ctime: meta?.ctime ?? 0,
		kind: meta?.kind ?? (isPathInsideRoot(path, tasksRootPath) ? 'task' : 'note'),
		inBounds: meta ? isLinkInBounds(meta, bounds) : false,
	};
}

export function buildPeriodTraceSnapshot(
	input: PeriodTraceSnapshotInput,
): PeriodTraceSnapshot {
	const hidden = new Set(input.hiddenProjectNames ?? HIDDEN_PROJECTS_DEFAULT);
	const visibleProjects = new Set(
		input.projects.filter((name) => !hidden.has(name)),
	);
	const tasksByProject = new Map<string, PeriodTraceTaskNode[]>();
	const totalTasksByProject = new Map<string, number>();

	for (const task of input.tasks) {
		if (hidden.has(task.projectName) || !visibleProjects.has(task.projectName)) {
			continue;
		}
		totalTasksByProject.set(
			task.projectName,
			(totalTasksByProject.get(task.projectName) ?? 0) + 1,
		);
		const classified = classifyOutlinkPaths(
			input.resolvedLinks[task.path],
			input.roots,
		);
		const links = {} as Record<PeriodTraceCategory, PeriodTraceLink[]>;
		let inBoundsCount = 0;
		let outOfBoundsCount = 0;
		for (const category of PERIOD_TRACE_CATEGORIES) {
			links[category] = classified[category]
				.map((path) =>
					toLink(path, input.notes, input.bounds, input.roots.tasksRootPath),
				)
				.sort(compareByTimeDesc);
			for (const link of links[category]) {
				if (link.inBounds) inBoundsCount += 1;
				else outOfBoundsCount += 1;
			}
		}

		const taskInBounds = isTaskInTimeBounds(task, input.bounds);
		if (!taskInBounds && inBoundsCount === 0) continue;

		const node: PeriodTraceTaskNode = {
			path: task.path,
			title: task.title,
			projectName: task.projectName,
			...(task.taskType ? { taskType: task.taskType } : {}),
			ctime: task.ctime,
			mtime: task.mtime,
			taskInBounds,
			links,
			inBoundsCount,
			outOfBoundsCount,
			lastActivityMs: 0,
		};
		node.lastActivityMs = computeTaskActivityMs(node, input.bounds.field);
		const list = tasksByProject.get(task.projectName) ?? [];
		list.push(node);
		tasksByProject.set(task.projectName, list);
	}

	const projects: PeriodTraceProjectNode[] = [];
	for (const [name, tasks] of tasksByProject) {
		tasks.sort(compareByActivityDesc);
		let inBoundsTaskCount = 0;
		let inBoundsLinkCount = 0;
		for (const task of tasks) {
			if (task.taskInBounds) inBoundsTaskCount += 1;
			inBoundsLinkCount += task.inBoundsCount;
		}
		projects.push({
			name,
			tasks,
			totalTaskCount: totalTasksByProject.get(name) ?? tasks.length,
			inBoundsTaskCount,
			inBoundsLinkCount,
			lastActivityMs: computeProjectActivityMs(tasks, input.bounds.field),
		});
	}

	const sorted = sortPeriodTraceProjects(projects);
	const summary = {
		projectCount: sorted.length,
		taskCount: 0,
		input: 0,
		output: 0,
		outcome: 0,
		other: 0,
		linkCount: 0,
		distinctLinkCount: 0,
	};
	const distinctLinks = new Set<string>();
	for (const project of sorted) {
		summary.taskCount += project.tasks.length;
		for (const path of collectInBoundsLinkPaths(project)) distinctLinks.add(path);
		for (const task of project.tasks) {
			for (const category of PERIOD_TRACE_CATEGORIES) {
				for (const link of task.links[category]) {
					if (!link.inBounds) continue;
					summary[category] += 1;
					summary.linkCount += 1;
				}
			}
		}
	}
	summary.distinctLinkCount = distinctLinks.size;

	return {
		bounds: input.bounds,
		field: input.bounds.field,
		projects: sorted,
		summary,
	};
}

/** 先按时段内关联数降序 → 近期活动时间降序 → 项目名升序。 */
export function sortPeriodTraceProjects(
	projects: readonly PeriodTraceProjectNode[],
): PeriodTraceProjectNode[] {
	return [...projects].sort(
		(left, right) =>
			right.inBoundsLinkCount - left.inBoundsLinkCount ||
			right.lastActivityMs - left.lastActivityMs ||
			comparePaths(left.name, right.name),
	);
}

/** 默认只返回时段内关联；展开后返回全量。 */
export function collapseOutOfBounds(
	links: readonly PeriodTraceLink[],
	expanded: boolean,
): PeriodTraceLink[] {
	return expanded ? [...links] : links.filter((link) => link.inBounds);
}

/** 默认分类：时段内条目最多者；并列按 PERIOD_TRACE_CATEGORIES 顺序；全为 0 时取第一个总数 >0 者；全空返回 'input'。 */
export function pickPeriodTraceDefaultCategory(
	links: Readonly<Record<PeriodTraceCategory, readonly PeriodTraceLink[]>>,
): PeriodTraceCategory {
	let best: PeriodTraceCategory = 'input';
	let bestCount = 0;
	for (const category of PERIOD_TRACE_CATEGORIES) {
		const count = links[category].filter((link) => link.inBounds).length;
		if (count > bestCount) {
			best = category;
			bestCount = count;
		}
	}
	if (bestCount > 0) return best;
	for (const category of PERIOD_TRACE_CATEGORIES) {
		if (links[category].length > 0) return category;
	}
	return 'input';
}

/** 按 inBounds 拆成两个保序数组（不混排、不改原数组）。 */
export function splitPeriodTraceLinks(
	links: readonly PeriodTraceLink[],
): { inBounds: PeriodTraceLink[]; outOfBounds: PeriodTraceLink[] } {
	const inBounds: PeriodTraceLink[] = [];
	const outOfBounds: PeriodTraceLink[] = [];
	for (const link of links) {
		if (link.inBounds) {
			inBounds.push(link);
		} else {
			outOfBounds.push(link);
		}
	}
	return { inBounds, outOfBounds };
}

/** 选中分类仍有任一条目（含时段外）则沿用，否则回落默认分类（供 render 期兜底，刷新后无需额外清理）。 */
export function resolvePeriodTraceLinkCategory(
	links: Readonly<Record<PeriodTraceCategory, readonly PeriodTraceLink[]>>,
	selected: PeriodTraceCategory | null,
): PeriodTraceCategory {
	if (selected !== null && links[selected].length > 0) return selected;
	return pickPeriodTraceDefaultCategory(links);
}

/** 四类计数跨任务按路径去重（只统计时段内）。 */
export function buildPeriodTraceProjectCard(
	project: PeriodTraceProjectNode,
): PeriodTraceProjectCard {
	const seenByCategory: Record<PeriodTraceCategory, Set<string>> = {
		input: new Set(),
		output: new Set(),
		outcome: new Set(),
		other: new Set(),
	};

	for (const task of project.tasks) {
		for (const category of PERIOD_TRACE_CATEGORIES) {
			for (const link of task.links[category]) {
				if (!link.inBounds) continue;
				seenByCategory[category].add(link.path);
			}
		}
	}

	const categoryCounts = {} as Record<PeriodTraceCategory, number>;
	for (const category of PERIOD_TRACE_CATEGORIES) {
		categoryCounts[category] = seenByCategory[category].size;
	}

	return {
		name: project.name,
		taskCount: project.tasks.length,
		totalTaskCount: project.totalTaskCount,
		inBoundsTaskCount: project.inBoundsTaskCount,
		lastActivityMs: project.lastActivityMs,
		categoryCounts,
	};
}

/** 保留当前下钻层级；项目或任务失效时逐级回落，绝不越级保留脏路径。 */
export function prunePeriodTraceDrill(
	drill: PeriodTraceDrill,
	snapshot: PeriodTraceSnapshot,
): PeriodTraceDrill {
	if (drill.level === 'projects') return { level: 'projects' };
	const project = snapshot.projects.find((p) => p.name === drill.project);
	if (!project) return { level: 'projects' };
	if (drill.level === 'project') return { level: 'project', project: drill.project };
	if (!project.tasks.some((task) => task.path === drill.task)) {
		return { level: 'project', project: drill.project };
	}
	return { level: 'task', project: drill.project, task: drill.task };
}
