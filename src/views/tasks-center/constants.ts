import type { WorkspaceLeaf } from 'obsidian';
import type {
	ProjectListGroupMode,
	ProjectListSortMode,
	TaskListGroupMode,
	TaskListSortMode,
} from '../../settings';
import type { TaskFileEntry } from '../../tasks-center/types';
import type { TaskFilterTab } from '../task-filter-tabs';
import { isTaskFilterTab } from '../task-filter-tabs';
import { isCustomTaskFilterTabId } from '../task-custom-filter';
import { t } from '../../lang/helpter';

export const COMPACT_LAYOUT_BREAKPOINT = 720;
export const NARROW_LAYOUT_BREAKPOINT = 480;
export const HOVER_PREVIEW_REFRESH_RETRY_MS = 150;

/**
 * loading 态渲染延迟。
 *
 * 稳态刷新（解析缓存命中）通常在几十毫秒内结束，为它先重建一次 DOM 纯属浪费，
 * 还会让项目列表闪一下。超过这个时长还没加载完才真正画 loading。
 */
export const LOADING_RENDER_DELAY_MS = 120;

/** vault 事件合并窗口：批量建任务 / 批量保存时把 N 次刷新合并成 1 次。 */
export const VAULT_REFRESH_DEBOUNCE_MS = 150;

// 移动端 / 紧凑布局下的统一手势引擎参数（见 touch-gesture.ts）。
// 长按超过该时长且手指未移动 → 弹出任务属性菜单（替代桌面右键）。
export const TASK_ROW_LONG_PRESS_MS = 400;
// 手指位移超过该阈值（px）→ 判定为拖拽（重设父任务），并取消菜单定时器。
export const TASK_ROW_DRAG_MOVE_THRESHOLD = 10;

export interface IOTOTasksCenterViewState {
	selectedProject?: string;
	activeTaskFilterTab?: TaskFilterTab;
	taskSearchQuery?: string;
	taskSearchInputValue?: string;
	openedTaskPath?: string;
	previewLeafId?: string;
	taskListHeaderExpanded?: boolean;
	/** `null`（不落库）= 全部分类；`''` = 未分类。缺省表示全部分类。 */
	projectCategoryFilter?: string;
}

export const PROJECT_LIST_SORT_MODE_ORDER: ProjectListSortMode[] = [
	'incomplete-count',
	'incomplete-count-asc',
	'activity',
	'activity-asc',
	'name',
	'name-desc',
];

export const PROJECT_LIST_GROUP_MODE_ORDER: ProjectListGroupMode[] = [
	'none',
	'category',
];

export const TASK_LIST_SORT_MODE_ORDER: TaskListSortMode[] = [
	'created-desc',
	'created-asc',
	'updated-desc',
	'updated-asc',
	'name-asc',
	'name-desc',
	'priority-desc',
	'priority-asc',
];

export const TASK_LIST_GROUP_MODE_ORDER: TaskListGroupMode[] = [
	'none',
	'status',
	'priority',
];

export function getWorkspaceLeafId(leaf: WorkspaceLeaf | null): string | null {
	if (!leaf) {
		return null;
	}

	const candidate = leaf as WorkspaceLeaf & { id?: unknown };
	return typeof candidate.id === 'string' ? candidate.id : null;
}

export function parseViewState(state: unknown): IOTOTasksCenterViewState {
	if (!state || typeof state !== 'object') {
		return {};
	}

	const candidate = state as Record<string, unknown>;
	return {
		selectedProject:
			typeof candidate.selectedProject === 'string'
				? candidate.selectedProject
				: undefined,
		taskSearchQuery:
			typeof candidate.taskSearchQuery === 'string'
				? candidate.taskSearchQuery
				: undefined,
		taskSearchInputValue:
			typeof candidate.taskSearchInputValue === 'string'
				? candidate.taskSearchInputValue
				: undefined,
		openedTaskPath:
			typeof candidate.openedTaskPath === 'string'
				? candidate.openedTaskPath
				: undefined,
		previewLeafId:
			typeof candidate.previewLeafId === 'string'
				? candidate.previewLeafId
				: undefined,
		activeTaskFilterTab:
			isTaskFilterTab(candidate.activeTaskFilterTab) ||
			isCustomTaskFilterTabId(candidate.activeTaskFilterTab)
				? candidate.activeTaskFilterTab
				: undefined,
		taskListHeaderExpanded:
			typeof candidate.taskListHeaderExpanded === 'boolean'
				? candidate.taskListHeaderExpanded
				: undefined,
		projectCategoryFilter:
			typeof candidate.projectCategoryFilter === 'string'
				? candidate.projectCategoryFilter
				: undefined,
	};
}

export function isIncompleteTaskStatus(
	statusKey: TaskFileEntry['status']['key'],
): boolean {
	return statusKey === 'todo' || statusKey === 'in-progress';
}

export function getTaskDropValidationMessage(
	reason: 'self' | 'descendant' | 'missing',
): string {
	switch (reason) {
		case 'self':
			return t('view.notice.invalidDropSelf');
		case 'descendant':
			return t('view.notice.invalidDropDescendant');
		case 'missing':
			return t('view.notice.invalidDropUnavailable');
	}
}

// 视图内 DOM 选择器常量（从 iotoTasksCenterView 抽取，供子模块共用）。
export const TASK_LIST_CLASS = 'ioto-tasks-center__task-list';
export const TASK_ROW_CLASS = 'ioto-tasks-center__task-row';
export const TAB_BUTTON_SELECTOR = '.ioto-tasks-center__tab';
export const TAB_COUNT_SELECTOR = '.ioto-tasks-center__tab-count';
export const TASK_FILTER_SWITCHER_SELECTOR =
	'.ioto-tasks-center__task-filter-switcher';
export const TASK_FILTER_SWITCHER_NAME_SELECTOR =
	'.ioto-tasks-center__task-filter-switcher-name';
export const TASK_LIST_DESC_SELECTOR =
	'.ioto-tasks-center__pane--tasks .ioto-tasks-center__task-list-desc';
export const TASK_SEARCH_ROW_SELECTOR =
	'.ioto-tasks-center__pane--tasks .ioto-tasks-center__task-search-row';
export const HEADER_TOGGLE_BUTTON_SELECTOR =
	'.ioto-tasks-center__pane--tasks .ioto-tasks-center__header-toggle-button';

export type TaskOpenTarget =
	| 'adjacent-preview'
	| 'current-pane-tab'
	| 'right-split-tab';
