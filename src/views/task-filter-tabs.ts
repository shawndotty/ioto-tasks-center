import type { CustomTaskFilterTabConfig } from '../settings-types';
import { t } from '../lang/helpter';
import type { TaskFileEntry } from '../tasks-center/types';
import {
	compileCustomTaskFilter,
	isCustomTaskFilterTabId,
	type CustomTaskFilterTabId,
} from './task-custom-filter';

export type BuiltinTaskFilterTab =
	| 'today'
	| 'incomplete'
	| 'completed'
	| 'all'
	| 'core';

export type TaskFilterTab = BuiltinTaskFilterTab | CustomTaskFilterTabId;

/** tab 的注册顺序：所有可见性计算与回退都只认这一份顺序。 */
const TASK_FILTER_TAB_ORDER: BuiltinTaskFilterTab[] = [
	'core',
	'today',
	'incomplete',
	'completed',
	'all',
];

export interface TaskFilterTabDefinition {
	id: TaskFilterTab;
	kind: 'builtin' | 'custom';
	label: string;
}

/**
 * tab 注册表：内置 5 项固定在前，自定义 tab 按 `customTabs` 数组顺序跟在后面。
 */
export function getTaskFilterTabDefinitions(
	customTabs: readonly CustomTaskFilterTabConfig[] = [],
): TaskFilterTabDefinition[] {
	return [
		...TASK_FILTER_TAB_ORDER.map((id) => ({
			id,
			kind: 'builtin' as const,
			label: t(`task.filter.${id}`),
		})),
		...customTabs.map((config) => ({
			id: config.id as TaskFilterTab,
			kind: 'custom' as const,
			label: config.label,
		})),
	];
}

export function getTaskFilterTabs(
	customTabs: readonly CustomTaskFilterTabConfig[] = [],
): Array<{
	key: TaskFilterTab;
	label: string;
}> {
	return getTaskFilterTabDefinitions(customTabs).map((definition) => ({
		key: definition.id,
		label: definition.label,
	}));
}

function getOrderedValidTabIds(
	customTabs: readonly CustomTaskFilterTabConfig[],
): TaskFilterTab[] {
	const seen = new Set<TaskFilterTab>();
	const ordered: TaskFilterTab[] = [];
	for (const tab of getTaskFilterTabDefinitions(customTabs)) {
		if (!seen.has(tab.id)) {
			seen.add(tab.id);
			ordered.push(tab.id);
		}
	}
	return ordered;
}

function collectHiddenSet(
	hiddenIds: readonly string[],
	validIds: readonly TaskFilterTab[],
): Set<TaskFilterTab> {
	const validSet = new Set<TaskFilterTab>(validIds);
	const hiddenSet = new Set<TaskFilterTab>();
	for (const item of hiddenIds) {
		if (typeof item === 'string' && validSet.has(item as TaskFilterTab)) {
			hiddenSet.add(item as TaskFilterTab);
		}
	}
	return hiddenSet;
}

/**
 * 按注册表顺序返回可见 tab。隐藏名单覆盖全部时兜底首个 tab（`core`），
 * 保证调用方永远拿到非空列表、不会渲染出没有激活项的 tab 栏。
 */
export function resolveVisibleTaskFilterTabs(
	hiddenIds: readonly string[],
	customTabs: readonly CustomTaskFilterTabConfig[] = [],
): Array<{ key: TaskFilterTab; label: string }> {
	const hiddenSet = new Set<string>(hiddenIds);
	const allTabs = getTaskFilterTabs(customTabs);
	const visibleTabs = allTabs.filter((tab) => !hiddenSet.has(tab.key));
	if (visibleTabs.length > 0) {
		return visibleTabs;
	}

	const fallbackTab = allTabs[0];
	return fallbackTab ? [fallbackTab] : [];
}

/**
 * 归一化持久化的隐藏名单：非数组 → `[]`，非法项（含已删除自定义 id）丢弃、去重，
 * 并按注册表顺序输出。覆盖全部 tab 的非法状态整体回落成 `[]`（全显示）。
 */
export function normalizeHiddenTaskFilterTabs(
	value: unknown,
	customTabs: readonly CustomTaskFilterTabConfig[] = [],
): string[] {
	if (!Array.isArray(value)) {
		return [];
	}

	const orderedIds = getOrderedValidTabIds(customTabs);
	const hiddenSet = collectHiddenSet(value, orderedIds);
	if (orderedIds.length - hiddenSet.size < 1) {
		return [];
	}

	return orderedIds.filter((id) => hiddenSet.has(id));
}

/**
 * 切换单个 tab 的可见性，返回新的隐藏名单（按注册表顺序）。
 * 关闭最后一个可见 tab（含只剩自定义 tab）时原样返回规范化后的名单，供 updater 跳过写盘。
 */
export function setTaskFilterTabVisible(
	hiddenIds: readonly string[],
	id: TaskFilterTab,
	visible: boolean,
	customTabs: readonly CustomTaskFilterTabConfig[] = [],
): string[] {
	const orderedIds = getOrderedValidTabIds(customTabs);
	const validSet = new Set<TaskFilterTab>(orderedIds);
	const beforeSet = collectHiddenSet(hiddenIds, orderedIds);

	if (!validSet.has(id)) {
		return orderedIds.filter((tabId) => beforeSet.has(tabId));
	}

	const nextSet = new Set(beforeSet);
	if (visible) {
		nextSet.delete(id);
	} else {
		nextSet.add(id);
		if (orderedIds.length - nextSet.size < 1) {
			return orderedIds.filter((tabId) => beforeSet.has(tabId));
		}
	}

	return orderedIds.filter((tabId) => nextSet.has(tabId));
}

/**
 * 激活项被隐藏时回退到可见列表首项。只在 `render()` 单点调用，
 * 避免各消费点各自写一遍兜底逻辑。
 */
export function resolveActiveTaskFilterTab(
	active: TaskFilterTab,
	visible: ReadonlyArray<{ key: TaskFilterTab }>,
): TaskFilterTab {
	if (visible.some((tab) => tab.key === active)) {
		return active;
	}

	return visible[0]?.key ?? 'core';
}

/** 仅守卫 5 个内置 tab；自定义 tab 请用 `isCustomTaskFilterTabId`。 */
export function isTaskFilterTab(value: unknown): value is BuiltinTaskFilterTab {
	return (
		value === 'today' ||
		value === 'incomplete' ||
		value === 'completed' ||
		value === 'all' ||
		value === 'core'
	);
}

export function getTaskFilterCounts(
	tasks: TaskFileEntry[],
	now: Date = new Date(),
	customTabs: readonly CustomTaskFilterTabConfig[] = [],
	getProps?: (task: TaskFileEntry) => Record<string, unknown> | undefined,
): Record<string, number> {
	const counts: Record<string, number> = {
		today: tasks.filter((task) => matchesTaskFilterTab(task, 'today', now))
			.length,
		incomplete: tasks.filter((task) =>
			matchesTaskFilterTab(task, 'incomplete', now),
		).length,
		completed: tasks.filter((task) =>
			matchesTaskFilterTab(task, 'completed', now),
		).length,
		all: tasks.length,
		core: tasks.filter((task) => matchesTaskFilterTab(task, 'core', now))
			.length,
	};
	for (const config of customTabs) {
		const matcher = compileCustomTaskFilter(config);
		counts[config.id] = tasks.filter((task) =>
			matcher(task, getProps?.(task)),
		).length;
	}
	return counts;
}

export function matchesTaskFilterTab(
	task: TaskFileEntry,
	tab: BuiltinTaskFilterTab,
	now: Date = new Date(),
): boolean {
	if (tab === 'all') {
		return true;
	}

	if (tab === 'today') {
		return isTaskCreatedToday(task, now);
	}

	if (tab === 'completed') {
		return task.status.key === 'completed';
	}

	if (tab === 'core') {
		return task.starred;
	}

	return isIncompleteTaskStatus(task.status.key);
}

export function isTaskCreatedToday(
	task: TaskFileEntry,
	now: Date = new Date(),
): boolean {
	return isSameLocalDate(new Date(task.ctime), now);
}

export function isSameLocalDate(left: Date, right: Date): boolean {
	return (
		left.getFullYear() === right.getFullYear() &&
		left.getMonth() === right.getMonth() &&
		left.getDate() === right.getDate()
	);
}

function isIncompleteTaskStatus(
	statusKey: TaskFileEntry['status']['key'],
): boolean {
	return statusKey === 'todo' || statusKey === 'in-progress';
}

export function reorderCustomTaskFilterTabs(
	customTabs: readonly CustomTaskFilterTabConfig[],
	draggedId: string,
	targetId: string,
	position: 'before' | 'after',
): CustomTaskFilterTabConfig[] {
	if (draggedId === targetId || !isCustomTaskFilterTabId(draggedId)) {
		return customTabs as CustomTaskFilterTabConfig[];
	}
	const dragged = customTabs.find((config) => config.id === draggedId);
	const targetIdxInOriginal = customTabs.findIndex(
		(config) => config.id === targetId,
	);
	if (!dragged || targetIdxInOriginal < 0) {
		return customTabs as CustomTaskFilterTabConfig[];
	}

	const rest = customTabs.filter((config) => config.id !== draggedId);
	const idx = rest.findIndex((config) => config.id === targetId);
	if (idx < 0) {
		return customTabs as CustomTaskFilterTabConfig[];
	}
	const insertAt = position === 'before' ? idx : idx + 1;
	return [...rest.slice(0, insertAt), dragged, ...rest.slice(insertAt)];
}

export function getCustomTabDropPosition(
	clientX: number,
	rectLeft: number,
	rectWidth: number,
): 'before' | 'after' {
	return clientX < rectLeft + rectWidth / 2 ? 'before' : 'after';
}
