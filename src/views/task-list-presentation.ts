import { t } from '../lang/helpter';
import type {
	TaskListCustomSortDirection,
	TaskListGroupMode,
	TaskListSortMode,
} from '../settings';
import type { TaskFileEntry, TaskFileStatus } from '../tasks-center/types';

export interface TaskPresentationSection {
	key: string;
	label: string | null;
	tasks: TaskFileEntry[];
}

/** 任务列表排序参数：基础排序 + 可选的自定义属性优先排序。 */
export interface TaskSortOptions {
	sortMode: TaskListSortMode;
	/** 自定义属性名；空串 / 缺省 = 关闭自定义排序，只走 `sortMode`。 */
	customProperty?: string;
	/** 自定义属性排序方向（仅属性名非空时生效，默认 `asc`）。 */
	customDirection?: TaskListCustomSortDirection;
}

const STATUS_GROUP_ORDER: TaskFileStatus['key'][] = [
	'todo',
	'in-progress',
	'completed',
	'empty',
];

export function buildTaskPresentationSections(
	tasks: TaskFileEntry[],
	options: TaskSortOptions & {
		groupMode: TaskListGroupMode;
	},
): TaskPresentationSection[] {
	const sortedTasks = sortTasksForPresentation(tasks, options);
	return groupTasksForPresentation(
		sortedTasks,
		options.groupMode,
		options.sortMode,
	);
}

export function sortTasksForPresentation(
	tasks: TaskFileEntry[],
	options: TaskListSortMode | TaskSortOptions,
): TaskFileEntry[] {
	const normalizedOptions = normalizeSortOptions(options);
	const sortedTasks = [...tasks];
	sortedTasks.sort((left, right) =>
		compareTasks(left, right, normalizedOptions),
	);
	return sortedTasks;
}

function normalizeSortOptions(
	options: TaskListSortMode | TaskSortOptions,
): TaskSortOptions {
	if (typeof options === 'string') {
		return { sortMode: options };
	}

	return {
		sortMode: options.sortMode,
		customProperty: options.customProperty?.trim() ?? '',
		customDirection: options.customDirection === 'desc' ? 'desc' : 'asc',
	};
}

export function groupTasksForPresentation(
	tasks: TaskFileEntry[],
	groupMode: TaskListGroupMode,
	sortMode: TaskListSortMode = 'created-desc',
): TaskPresentationSection[] {
	if (groupMode === 'none') {
		return [
			{
				key: 'all',
				label: null,
				tasks: [...tasks],
			},
		];
	}

	if (groupMode === 'priority') {
		return buildPrioritySections(tasks, sortMode);
	}

	const sections: TaskPresentationSection[] = [];
	for (const statusKey of STATUS_GROUP_ORDER) {
		const groupTasks = tasks.filter(
			(task) => task.status.key === statusKey,
		);
		if (groupTasks.length === 0) {
			continue;
		}

		sections.push({
			key: statusKey,
			label: getStatusGroupLabel(statusKey),
			tasks: groupTasks,
		});
	}
	return sections;
}

function compareTasks(
	left: TaskFileEntry,
	right: TaskFileEntry,
	options: TaskSortOptions,
): number {
	const customProperty = options.customProperty?.trim() ?? '';
	if (customProperty) {
		const leftValue = resolveSortValue(left, customProperty);
		const rightValue = resolveSortValue(right, customProperty);

		// 分区比较：有属性值的整体在前，无属性值的整体在后；
		// 两侧都有值时按属性值比较，同值 / 都无值时回退基础排序。
		if (leftValue !== null && rightValue === null) {
			return -1;
		}
		if (leftValue === null && rightValue !== null) {
			return 1;
		}
		if (leftValue !== null && rightValue !== null) {
			const customCompare = comparePropertyValue(leftValue, rightValue);
			if (customCompare !== 0) {
				return options.customDirection === 'desc'
					? -customCompare
					: customCompare;
			}
		}
	}

	return compareTasksByMode(left, right, options.sortMode);
}

/** 从任务 frontmatter 标量属性表取值；缺失 / 空串 / 纯空白视为无值。 */
function resolveSortValue(
	task: TaskFileEntry,
	property: string,
): string | null {
	const raw = task.propertyValues?.[property];
	if (typeof raw !== 'string') {
		return null;
	}

	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

const NUMERIC_VALUE_PATTERN = /^-?\d+(\.\d+)?$/;

type SortValueKind = 'number' | 'boolean' | 'string';

const SORT_VALUE_KIND_ORDER: Record<SortValueKind, number> = {
	number: 0,
	boolean: 1,
	string: 2,
};

function classifySortValue(value: string): SortValueKind {
	if (NUMERIC_VALUE_PATTERN.test(value)) {
		return 'number';
	}

	const lower = value.toLowerCase();
	if (lower === 'true' || lower === 'false') {
		return 'boolean';
	}

	return 'string';
}

/** 不乘方向；混合类型先按 kind 分档，保证比较器满足全序。 */
function comparePropertyValue(left: string, right: string): number {
	const leftKind = classifySortValue(left);
	const rightKind = classifySortValue(right);
	if (leftKind !== rightKind) {
		return SORT_VALUE_KIND_ORDER[leftKind] - SORT_VALUE_KIND_ORDER[rightKind];
	}

	if (leftKind === 'number') {
		return Number(left) - Number(right);
	}

	if (leftKind === 'boolean') {
		const leftRank = left.toLowerCase() === 'true' ? 1 : 0;
		const rightRank = right.toLowerCase() === 'true' ? 1 : 0;
		return leftRank - rightRank;
	}

	return left.localeCompare(right, 'zh-Hans-CN');
}

function compareTasksByMode(
	left: TaskFileEntry,
	right: TaskFileEntry,
	sortMode: TaskListSortMode,
): number {
	switch (sortMode) {
		case 'created-desc':
			return (
				compareNumberDesc(left.ctime, right.ctime) ||
				compareName(left, right)
			);
		case 'created-asc':
			return (
				compareNumberAsc(left.ctime, right.ctime) ||
				compareName(left, right)
			);
		case 'updated-desc':
			return (
				compareNumberDesc(left.mtime, right.mtime) ||
				compareName(left, right)
			);
		case 'updated-asc':
			return (
				compareNumberAsc(left.mtime, right.mtime) ||
				compareName(left, right)
			);
		case 'name-desc':
			return compareName(right, left);
		case 'name-asc':
			return compareName(left, right);
		case 'priority-desc':
			return (
				comparePriority(left, right, 'desc') || compareName(left, right)
			);
		case 'priority-asc':
			return (
				comparePriority(left, right, 'asc') || compareName(left, right)
			);
	}
}

function compareNumberDesc(left: number, right: number): number {
	return right - left;
}

function compareNumberAsc(left: number, right: number): number {
	return left - right;
}

function compareName(left: TaskFileEntry, right: TaskFileEntry): number {
	return (
		left.basename.localeCompare(right.basename, 'zh-Hans-CN') ||
		left.path.localeCompare(right.path, 'zh-Hans-CN')
	);
}

function comparePriority(
	left: TaskFileEntry,
	right: TaskFileEntry,
	direction: 'desc' | 'asc',
): number {
	const leftPriority = left.priority;
	const rightPriority = right.priority;

	if (leftPriority === undefined && rightPriority === undefined) {
		return 0;
	}

	if (leftPriority === undefined) {
		return 1;
	}

	if (rightPriority === undefined) {
		return -1;
	}

	return direction === 'desc'
		? leftPriority - rightPriority
		: rightPriority - leftPriority;
}

function buildPrioritySections(
	tasks: TaskFileEntry[],
	sortMode: TaskListSortMode,
): TaskPresentationSection[] {
	const groupedTasks = new Map<number, TaskFileEntry[]>();
	const unsetTasks: TaskFileEntry[] = [];

	for (const task of tasks) {
		if (task.priority === undefined) {
			unsetTasks.push(task);
			continue;
		}

		const priorityTasks = groupedTasks.get(task.priority);
		if (priorityTasks) {
			priorityTasks.push(task);
			continue;
		}

		groupedTasks.set(task.priority, [task]);
	}

	const orderedPriorities = [...groupedTasks.keys()].sort((left, right) =>
		sortMode === 'priority-asc' ? right - left : left - right,
	);

	const sections = orderedPriorities.map((priority) => ({
		key: `priority-${priority}`,
		label: `P${priority}`,
		tasks: groupedTasks.get(priority) ?? [],
	}));

	if (unsetTasks.length > 0) {
		sections.push({
			key: 'priority-unset',
			label: t('task.group.priorityUnset'),
			tasks: unsetTasks,
		});
	}

	return sections;
}

function getStatusGroupLabel(statusKey: TaskFileStatus['key']): string {
	switch (statusKey) {
		case 'todo':
			return t('task.status.todo');
		case 'in-progress':
			return t('task.status.inProgress');
		case 'completed':
			return t('task.status.completed');
		case 'empty':
			return t('task.status.empty');
	}
}
