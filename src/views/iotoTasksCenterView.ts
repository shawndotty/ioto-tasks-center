import {
	type HoverPopover,
	ItemView,
	TFile,
	WorkspaceLeaf,
} from 'obsidian';

import type { TaskPriorityValue } from '../tasks-center/task-priority';

import {
	type BatchTaskItem,
	type BatchTaskTemplate,
	type BatchTemplateConfig,
} from '../tasks-center/batch-task-template';
import type {
	TaskCreationType,
	TaskTemplateConfig,
} from '../tasks-center/task-template-config';
import type {
	ProjectListGroupMode,
	ProjectListSortMode,
	TaskLinkBadgeBackgroundMode,
	TaskListCustomSortDirection,
	TaskListGroupMode,
	TaskListSortMode,
	TaskListTimeFilter,
	TaskSearchEntryMode,
	TasksCenterAppearanceMode,
	CustomTaskFilterTabConfig,
	TaskViewAppearanceStyle,
} from '../settings';
import { t } from '../lang/helpter';
import { applyTasksCenterAppearance } from './appearance-style';
import { resolveTaskDisplayTitle } from '../tasks-center/task-display-title';
import type {
	IncompleteChecklistItem,
	ProjectFolderEntry,
	ProjectListResult,
	TaskFileEntry,
	TaskFileListResult,
} from '../tasks-center/types';
import {
	TaskOutlinkPopover,
	type TaskOutlinkCategory,
} from '../ui/task-outlink-popover';
import { TaskStatusChecklistPopover } from '../ui/task-status-checklist-popover';
import { TaskSearchModal } from '../ui/task-search-modal';
import {
	handleTaskDragStart,
	handleTaskDragOver,
	handleTaskDragLeave,
	handleTaskDrop,
	setCurrentDropTarget,
	clearTaskDragState,
	getTaskRowElements,
	findTaskRowByPath,
	assignDraggedTaskToParent,
	handleRemoveUpTaskDragOver,
	handleRemoveUpTaskDragLeave,
	handleRemoveUpTaskDrop,
	clearCurrentTaskDropTargetClasses,
	removeDraggedTaskParent,
} from './tasks-center/drag-controller';
import {
	resolveActiveTaskFilterTab,
	resolveVisibleTaskFilterTabs,
	type TaskFilterTab,
} from './task-filter-tabs';
import * as SearchController from './tasks-center/search-controller';
import {
	filterCustomTaskFilterTabsForProject,
	hasCustomFilterPropertyCondition,
} from './task-custom-filter';
import {
	refreshFromVaultChange,
	loadProjects,
	loadTasks,
	getCachedTaskPath,
	selectProject,
	refreshProjectIncompleteCounts as refreshProjectIncompleteCountsFn,
} from './tasks-center/data-loader';
import { LOADING_RENDER_DELAY_MS } from './tasks-center/constants';
import {
	triggerBatchCreateFromTemplate,
	executeBatchCreate,
	canCreateTask,
	getAddTaskButtonLabel,
	getAddTaskButtonTooltip,
	canCreateProject as canCreateProjectFn,
	getAddProjectButtonLabel as getAddProjectButtonLabelFn,
	handleCreateProject,
	showTaskCreationMenu as showTaskCreationMenuFn,
	handleCreateTask,
	handleCreateSubtask,
	applyCreatedTaskSettings,
	updateTaskPriority,
	clearTaskPriority,
	updateTaskStarred,
	clearTaskStarred,
	confirmAndDeleteTask,
	renameTask,
} from './tasks-center/task-operations';
import { captureProjectListScrollTop } from './project-list-scroll';
import { filterProjectsByCategory } from './project-list-group';
import { captureTaskListScrollTop } from './task-list-scroll';
import { renderProjectsPane } from './tasks-center/projects-pane-renderer';
import {
	renderTasksPane as renderTasksPaneFn,
} from './tasks-center/tasks-pane-renderer';
import { renderTaskRows as renderTaskRowsFn } from './tasks-center/task-row-renderer';
import {
	bindTaskSubtaskPopover as bindTaskSubtaskPopoverFn,
	bindTaskOutlinkPopover as bindTaskOutlinkPopoverFn,
	bindTaskStatusChecklistPopover as bindTaskStatusChecklistPopoverFn,
} from './tasks-center/popover-controller';
import {
	queueOutlinkBadgeUpdate as queueOutlinkBadgeUpdateFn,
	updateTaskOutlinkBadges as updateTaskOutlinkBadgesFn,
} from './tasks-center/outlink-badge-sync';
import {
	getWorkspaceLeafId,
	parseViewState,
	type TaskOpenTarget,
} from './tasks-center/constants';
import { createTaskSearchSession } from './tasks-center/task-search-session';
import type { TaskSearchHit } from './tasks-center/task-search-index';
import {
	renderTaskSearchRow as renderTaskSearchRowFn,
} from './tasks-center/task-search-row';
import {
	getActiveTaskPath as getActiveTaskPathFn,
	getPreviewLeafFilePath as getPreviewLeafFilePathFn,
	activatePreviewLeaf as activatePreviewLeafFn,
	ensurePreviewLeaf as ensurePreviewLeafFn,
	isLeafAvailable,
	findLeafByFilePath,
	findLeafById,
} from './tasks-center/preview-leaf';
import {
	showProjectContextMenu,
	showProjectPresentationMenu,
	showTaskPresentationMenu,
	showTaskPriorityMenu,
	showTaskSubtaskTypeMenu,
} from './tasks-center/menus';
import {
	setTaskSearchQuery as setTaskSearchQueryFn,
	focusTaskSearch as focusTaskSearchFn,
	focusFirstTaskRow as focusFirstTaskRowFn,
	getTaskSearchSummary as getTaskSearchSummaryFn,
	getTaskSearchHit as getTaskSearchHitFn,
	applyTaskSearch as applyTaskSearchFn,
	getTaskFilterCounts as getTaskFilterCountsFn,
	getTaskFilterSwitcherTexts as getTaskFilterSwitcherTextsFn,
	renderTaskListIncremental as renderTaskListIncrementalFn,
	syncTaskSearchCount as syncTaskSearchCountFn,
} from './tasks-center/task-search-ops';
import type { TaskFilterSwitcherTexts } from './tasks-center/task-search-ops';
import { renderTaskTabs as renderTaskTabsFn } from './tasks-center/task-tabs-renderer';
import {
	getTasksForActiveTab as getTasksForActiveTabFn,
	getVisibleTasks as getVisibleTasksFn,
	getTaskPresentationSections as getTaskPresentationSectionsFn,
	isTaskGroupCollapsed as isTaskGroupCollapsedFn,
	isProjectGroupCollapsed as isProjectGroupCollapsedFn,
	toggleTaskGroupCollapsed as toggleTaskGroupCollapsedFn,
	toggleProjectGroupCollapsed as toggleProjectGroupCollapsedFn,
	isSubtasksCollapsed as isSubtasksCollapsedFn,
	toggleSubtasksCollapsed as toggleSubtasksCollapsedFn,
	toggleBatchEditMode as toggleBatchEditModeFn,
	toggleTaskSelected as toggleTaskSelectedFn,
	getSelectedTasks as getSelectedTasksFn,
	selectAllVisibleTasks as selectAllVisibleTasksFn,
	clearSelection as clearSelectionFn,
	syncCollapsedTaskGroups as syncCollapsedTaskGroupsFn,
	syncCollapsedProjectGroups as syncCollapsedProjectGroupsFn,
	getTaskListDescription as getTaskListDescriptionFn,
	buildDirectChildTasksForCurrentProject as buildDirectChildTasksForCurrentProjectFn,
} from './tasks-center/task-list-queries';
import {
	triggerTaskHoverPreview as triggerTaskHoverPreviewFn,
	shouldDeferVaultRefresh as shouldDeferVaultRefreshFn,
	scheduleDeferredVaultRefresh as scheduleDeferredVaultRefreshFn,
	clearDeferredVaultRefreshState as clearDeferredVaultRefreshStateFn,
} from './tasks-center/deferred-refresh';
import {
	renderCompactProjectSwitcher as renderCompactProjectSwitcherFn,
	isMobileTaskListLayout as isMobileTaskListLayoutFn,
	toggleTaskListHeaderExpanded as toggleTaskListHeaderExpandedFn,
	applyTaskListHeaderCollapsed as applyTaskListHeaderCollapsedFn,
	canSwitchProjects as canSwitchProjectsFn,
	startResizeObserver as startResizeObserverFn,
	stopResizeObserver as stopResizeObserverFn,
} from './tasks-center/compact-layout';
import {
	renderTaskFilterEmptyState as renderTaskFilterEmptyStateFn,
	renderTaskSearchEmptyState as renderTaskSearchEmptyStateFn,
	renderState as renderStateFn,
} from './tasks-center/empty-states';
import {
	openTaskFile as openTaskFileFn,
	openTaskFileAtChecklist as openTaskFileAtChecklistFn,
	openOutlinkFileInPreview as openOutlinkFileInPreviewFn,
	openProjectSpecByProject as openProjectSpecByProjectFn,
	openFileInPreview as openFileInPreviewFn,
	findReusablePreviewLeaf as findReusablePreviewLeafFn,
} from './tasks-center/task-file-opening';
import {
	buildCategoryPickerOptions,
	changeProjectCategory,
	planCategoryChange,
} from '../tasks-center/project-category-edit';
import { ProjectCategoryPickerModal } from '../ui/projectCategoryPickerModal';

export const IOTO_TASKS_CENTER_VIEW_TYPE = 'IOTOTasksCenter';

export class IOTOTasksCenterView extends ItemView {
	projects: ProjectFolderEntry[] = [];
	projectIncompleteCounts = new Map<string, number>();
	/** 项目活跃度（项目下任务文件的 max mtime，毫秒）；无任务文件时缺省为 0。 */
	projectActivityMtime = new Map<string, number>();
	projectCategoryByName = new Map<string, string>();
	/**
	 * 会话级分类筛选：`null` = 全部分类，`''` = 未分类，其余为分类名。
	 * 只做渲染层派生过滤，不写回 `projects`（那是全局项目集，被角标/排序/回退复用）。
	 */
	public projectCategoryFilter: string | null = null;
	public selectedProject: string | null = null;
	public tasks: TaskFileEntry[] = [];
	activeTaskFilterTab: TaskFilterTab = 'core';
	public taskSearchQuery = '';
	public taskSearchInputValue = '';
	public taskSearchInputEl: HTMLInputElement | null = null;
	public taskSearchCountEl: HTMLElement | null = null;
	public isTaskSearchModalOpen = false;
	openedTaskPath: string | null = null;
	openingTaskPath: string | null = null;
	draggingTaskPath: string | null = null;
	dropTargetTaskPath: string | null = null;
	invalidDropTargetTaskPath: string | null = null;
	isRemoveUpTaskDropTarget = false;
	previewLeaf: WorkspaceLeaf | null = null;
	readonly lastOpenedTaskByProject = new Map<string, string>();
	public readonly hoverPreviewParent: { hoverPopover: HoverPopover | null } =
		{
			hoverPopover: null,
		};
	outlinkPopover: TaskOutlinkPopover | null = null;
	taskStatusChecklistPopover: TaskStatusChecklistPopover | null = null;
	public taskSearchModal: TaskSearchModal | null = null;
	readonly pendingOutlinkBadgeUpdates = new Set<string>();
	outlinkBadgeUpdateTimer: number | null = null;
	pendingVaultRefresh = false;
	deferredVaultRefreshTimer: number | null = null;
	loadingRenderTimer: number | null = null;
	/**
	 * onOpen 排定的首轮刷新：工作区恢复紧随其后的 setState 直接复用它，
	 * 避免启动窗口内叠两轮全项目扫描（[[Plan-20261127-142715]] §P0-2-1）。
	 */
	private startupRefresh: Promise<void> | null = null;
	deferVaultRefreshForSubtaskCreation = false;
	projectResult: ProjectListResult = {
		status: 'success',
		projects: [],
	};
	public taskResult: TaskFileListResult | null = null;
	isProjectsLoading = false;
	public isTasksLoading = false;
	isCreatingProject = false;
	isCreatingTask = false;
	isUpdatingUpTask = false;
	isCompactLayout = false;
	isNarrowLayout = false;
	public isTaskListHeaderExpanded = false;
	public readonly collapsedTaskGroups = new Set<string>();
	public readonly collapsedProjectGroups = new Set<string>();
	readonly collapsedSubtaskParents = new Set<string>();
	public isBatchEditMode = false;
	readonly selectedTaskPaths = new Set<string>();
	projectListScrollTop = 0;
	taskListScrollTop = 0;
	refreshToken = 0;
	public resizeObserver: ResizeObserver | null = null;
	readonly getTasksRootPath: () => string;
	readonly getProjectListSortMode: () => ProjectListSortMode;
	readonly getProjectListGroupMode: () => ProjectListGroupMode;
	readonly getTaskListSortMode: () => TaskListSortMode;
	readonly getTaskListCustomSortProperty: () => string;
	readonly getTaskListCustomSortDirection: () => TaskListCustomSortDirection;
	readonly getTaskListGroupMode: () => TaskListGroupMode;
	readonly getTaskListTimeFilter: () => TaskListTimeFilter;
	readonly updateTaskListTimeFilter: (
		filter: TaskListTimeFilter,
	) => Promise<void>;
	readonly getShowTaskHierarchy: () => boolean;
	readonly getShowTaskPriority: () => boolean;
	readonly getColorTaskTitleByPriority: () => boolean;
	readonly getInputRootPath: () => string;
	readonly getOutputRootPath: () => string;
	readonly getOutcomeRootPath: () => string;
	readonly getShowTaskSubtaskCount: () => boolean;
	readonly getTaskLinkBadgeBackgroundMode: () => TaskLinkBadgeBackgroundMode;
	readonly getShowTaskOutlinkCounts: () => boolean;
	readonly getShowTaskInputOutlinkCount: () => boolean;
	readonly getShowTaskOutputOutlinkCount: () => boolean;
	readonly getShowTaskOutcomeOutlinkCount: () => boolean;
	readonly getHiddenProjectNames: () => string[];
	readonly getEnabledTaskCreationTypes: () => TaskCreationType[];
	readonly updateProjectListSortMode: (
		sortMode: ProjectListSortMode,
	) => Promise<void>;
	readonly updateProjectListGroupMode: (
		groupMode: ProjectListGroupMode,
	) => Promise<void>;
	readonly updateTaskListSortMode: (
		sortMode: TaskListSortMode,
	) => Promise<void>;
	readonly updateTaskListCustomSortProperty: (
		property: string,
	) => Promise<void>;
	readonly updateTaskListCustomSortDirection: (
		direction: TaskListCustomSortDirection,
	) => Promise<void>;
	readonly updateTaskListGroupMode: (
		groupMode: TaskListGroupMode,
	) => Promise<void>;
	readonly updateShowTaskHierarchy: (show: boolean) => Promise<void>;
	readonly updateShowTaskPriority: (show: boolean) => Promise<void>;
	readonly getTaskTemplateConfig: (
		type: TaskCreationType,
	) => TaskTemplateConfig;
	readonly getDateTaskDateFormat: () => string;
	readonly setProjectHidden: (
		projectName: string,
		hidden: boolean,
	) => Promise<void>;
	readonly getBatchTemplateConfig: () => BatchTemplateConfig;
	readonly getTaskSearchEntryMode: () => TaskSearchEntryMode;
	readonly getUseIOTOTaskViewAsDefault: () => boolean;
	readonly getProjectCategoryOptions: () => string[];
	readonly addProjectCategoryOption: (category: string) => Promise<void>;
	readonly getShowProjectNameInTaskList: () => boolean;
	/** 任务列表筛选标签的隐藏名单（全局偏好，不进 view state）。 */
	readonly getHiddenTaskFilterTabs: () => string[];
	readonly getCustomTaskFilterTabs: () => CustomTaskFilterTabConfig[];
	readonly updateHiddenTaskFilterTabs: (ids: string[]) => Promise<void>;
	readonly updateCustomTaskFilterTabs: (
		configs: CustomTaskFilterTabConfig[],
	) => Promise<void>;
	/** 跟随哪一档 TaskView 外观（`appearanceStyle` 的只读快照）。 */
	readonly getAppearanceStyle: () => TaskViewAppearanceStyle;
	/** 任务中心外观模式（`default` / `follow`）。 */
	readonly getTasksCenterAppearanceMode: () => TasksCenterAppearanceMode;
	public readonly taskSearchSession = createTaskSearchSession();
	public taskFilterCountsCache: {
		key: string;
		counts: Record<string, number>;
	} | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		getTasksRootPath: () => string,
		getProjectListSortMode: () => ProjectListSortMode,
		getProjectListGroupMode: () => ProjectListGroupMode,
		getTaskListSortMode: () => TaskListSortMode,
		getTaskListGroupMode: () => TaskListGroupMode,
		getShowTaskHierarchy: () => boolean,
		getShowTaskPriority: () => boolean,
		getColorTaskTitleByPriority: () => boolean,
		getInputRootPath: () => string,
		getOutputRootPath: () => string,
		getOutcomeRootPath: () => string,
		getShowTaskSubtaskCount: () => boolean,
		getTaskLinkBadgeBackgroundMode: () => TaskLinkBadgeBackgroundMode,
		getShowTaskOutlinkCounts: () => boolean,
		getShowTaskInputOutlinkCount: () => boolean,
		getShowTaskOutputOutlinkCount: () => boolean,
		getShowTaskOutcomeOutlinkCount: () => boolean,
		getHiddenProjectNames: () => string[],
		getEnabledTaskCreationTypes: () => TaskCreationType[],
		updateProjectListSortMode: (
			sortMode: ProjectListSortMode,
		) => Promise<void>,
		updateProjectListGroupMode: (
			groupMode: ProjectListGroupMode,
		) => Promise<void>,
		updateTaskListSortMode: (sortMode: TaskListSortMode) => Promise<void>,
		updateTaskListGroupMode: (
			groupMode: TaskListGroupMode,
		) => Promise<void>,
		updateShowTaskHierarchy: (show: boolean) => Promise<void>,
		updateShowTaskPriority: (show: boolean) => Promise<void>,
		getTaskListTimeFilter: () => TaskListTimeFilter,
		updateTaskListTimeFilter: (filter: TaskListTimeFilter) => Promise<void>,
		getTaskTemplateConfig: (type: TaskCreationType) => TaskTemplateConfig,
		getDateTaskDateFormat: () => string,
		setProjectHidden: (
			projectName: string,
			hidden: boolean,
		) => Promise<void>,
		getBatchTemplateConfig: () => BatchTemplateConfig,
		getTaskSearchEntryMode: () => TaskSearchEntryMode,
		getUseIOTOTaskViewAsDefault: () => boolean,
		getProjectCategoryOptions: () => string[],
		addProjectCategoryOption: (category: string) => Promise<void>,
		getShowProjectNameInTaskList: () => boolean,
		getHiddenTaskFilterTabs: () => string[],
		getAppearanceStyle: () => TaskViewAppearanceStyle,
		getTasksCenterAppearanceMode: () => TasksCenterAppearanceMode,
		getTaskListCustomSortProperty: () => string,
		getTaskListCustomSortDirection: () => TaskListCustomSortDirection,
		updateTaskListCustomSortProperty: (property: string) => Promise<void>,
		updateTaskListCustomSortDirection: (
			direction: TaskListCustomSortDirection,
		) => Promise<void>,
		getCustomTaskFilterTabs: () => CustomTaskFilterTabConfig[] = () => [],
		updateHiddenTaskFilterTabs: (
			ids: string[],
		) => Promise<void> = async () => {},
		updateCustomTaskFilterTabs: (
			configs: CustomTaskFilterTabConfig[],
		) => Promise<void> = async () => {},
	) {
		super(leaf);
		this.navigation = true;
		this.getTasksRootPath = getTasksRootPath;
		this.getProjectListSortMode = getProjectListSortMode;
		this.getProjectListGroupMode = getProjectListGroupMode;
		this.getTaskListSortMode = getTaskListSortMode;
		this.getTaskListGroupMode = getTaskListGroupMode;
		this.getShowTaskHierarchy = getShowTaskHierarchy;
		this.getShowTaskPriority = getShowTaskPriority;
		this.getColorTaskTitleByPriority = getColorTaskTitleByPriority;
		this.getInputRootPath = getInputRootPath;
		this.getOutputRootPath = getOutputRootPath;
		this.getOutcomeRootPath = getOutcomeRootPath;
		this.getShowTaskSubtaskCount = getShowTaskSubtaskCount;
		this.getTaskLinkBadgeBackgroundMode = getTaskLinkBadgeBackgroundMode;
		this.getShowTaskOutlinkCounts = getShowTaskOutlinkCounts;
		this.getShowTaskInputOutlinkCount = getShowTaskInputOutlinkCount;
		this.getShowTaskOutputOutlinkCount = getShowTaskOutputOutlinkCount;
		this.getShowTaskOutcomeOutlinkCount = getShowTaskOutcomeOutlinkCount;
		this.getHiddenProjectNames = getHiddenProjectNames;
		this.getEnabledTaskCreationTypes = getEnabledTaskCreationTypes;
		this.updateProjectListSortMode = updateProjectListSortMode;
		this.updateProjectListGroupMode = updateProjectListGroupMode;
		this.updateTaskListSortMode = updateTaskListSortMode;
		this.updateTaskListGroupMode = updateTaskListGroupMode;
		this.updateShowTaskHierarchy = updateShowTaskHierarchy;
		this.updateShowTaskPriority = updateShowTaskPriority;
		this.getTaskListTimeFilter = getTaskListTimeFilter;
		this.updateTaskListTimeFilter = updateTaskListTimeFilter;
		this.getTaskTemplateConfig = getTaskTemplateConfig;
		this.getDateTaskDateFormat = getDateTaskDateFormat;
		this.setProjectHidden = setProjectHidden;
		this.getBatchTemplateConfig = getBatchTemplateConfig;
		this.getTaskSearchEntryMode = getTaskSearchEntryMode;
		this.getUseIOTOTaskViewAsDefault = getUseIOTOTaskViewAsDefault;
		this.getProjectCategoryOptions = getProjectCategoryOptions;
		this.addProjectCategoryOption = addProjectCategoryOption;
		this.getShowProjectNameInTaskList = getShowProjectNameInTaskList;
		this.getHiddenTaskFilterTabs = getHiddenTaskFilterTabs;
		this.getAppearanceStyle = getAppearanceStyle;
		this.getTasksCenterAppearanceMode = getTasksCenterAppearanceMode;
		this.getTaskListCustomSortProperty = getTaskListCustomSortProperty;
		this.getTaskListCustomSortDirection = getTaskListCustomSortDirection;
		this.updateTaskListCustomSortProperty =
			updateTaskListCustomSortProperty;
		this.updateTaskListCustomSortDirection =
			updateTaskListCustomSortDirection;
		this.getCustomTaskFilterTabs = getCustomTaskFilterTabs;
		this.updateHiddenTaskFilterTabs = updateHiddenTaskFilterTabs;
		this.updateCustomTaskFilterTabs = updateCustomTaskFilterTabs;
	}

	getViewType(): string {
		return IOTO_TASKS_CENTER_VIEW_TYPE;
	}

	getDisplayText(): string {
		return t('view.title');
	}

	getIcon(): string {
		return 'folder-kanban';
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass('ioto-tasks-center-view');
		// 首帧前就位，避免先闪默认外观（同四象限 [[Plan-20261116-052507]] §3.2）。
		this.applyAppearanceStyle();
		this.outlinkPopover = new TaskOutlinkPopover(
			this.contentEl.ownerDocument,
			this.app.workspace,
		);
		this.taskStatusChecklistPopover = new TaskStatusChecklistPopover(
			this.contentEl.ownerDocument,
		);
		this.taskSearchModal = new TaskSearchModal(this.app);
		this.registerEvent(
			this.app.metadataCache.on('changed', (file) => {
				if (!this.tasks.some((task) => task.path === file.path)) {
					return;
				}

				if (this.getShowTaskOutlinkCounts()) {
					this.queueOutlinkBadgeUpdate(file.path);
				}

				if (
					this.getCustomTaskFilterTabs().some((config) =>
						hasCustomFilterPropertyCondition(config.conditions),
					)
				) {
					this.taskFilterCountsCache = null;
					this.render();
				}
			}),
		);
		this.startResizeObserver();
		// Esc 退出批量编辑：监听挂在 contentEl 上，只有本视图获得焦点时才会收到事件，
		// 不会劫持其他面板。搜索框自身已 preventDefault + stopPropagation，事件不会到这里；
		// `isComposing` 防中文输入法候选态下误退。
		this.registerDomEvent(this.contentEl, 'keydown', (event: KeyboardEvent) => {
			if (!this.isBatchEditMode || event.key !== 'Escape' || event.isComposing) {
				return;
			}

			const target = event.target;
			if (
				target instanceof HTMLElement
				&& target.closest('input, textarea, [contenteditable="true"]')
			) {
				return;
			}

			event.preventDefault();
			this.toggleBatchEditMode();
		});
		// 首轮扫描不阻塞叶子打开：await 会让 onOpen 压住首帧渲染，
		// 且 setState（工作区恢复）赶在后面又排一轮全扫。
		this.startupRefresh = this.refreshFromVaultChange();
		this.startupRefresh.catch(() => undefined);
	}

	async onClose(): Promise<void> {
		this.startupRefresh = null;
		this.outlinkPopover?.destroy();
		this.outlinkPopover = null;
		this.taskStatusChecklistPopover?.destroy();
		this.taskStatusChecklistPopover = null;
		this.isTaskSearchModalOpen = false;
		this.taskSearchModal?.close();
		this.taskSearchModal = null;
		if (this.outlinkBadgeUpdateTimer !== null) {
			window.clearTimeout(this.outlinkBadgeUpdateTimer);
			this.outlinkBadgeUpdateTimer = null;
		}
		this.pendingOutlinkBadgeUpdates.clear();
		this.stopResizeObserver();
		if (this.deferredVaultRefreshTimer !== null) {
			window.clearTimeout(this.deferredVaultRefreshTimer);
			this.deferredVaultRefreshTimer = null;
		}
		if (this.loadingRenderTimer !== null) {
			window.clearTimeout(this.loadingRenderTimer);
			this.loadingRenderTimer = null;
		}
		this.contentEl.empty();
	}

	getState(): Record<string, unknown> {
		return {
			selectedProject: this.selectedProject ?? undefined,
			activeTaskFilterTab: this.activeTaskFilterTab,
			taskSearchQuery: this.taskSearchQuery || undefined,
			taskSearchInputValue: this.taskSearchInputValue || undefined,
			openedTaskPath: this.openedTaskPath ?? undefined,
			previewLeafId: getWorkspaceLeafId(this.previewLeaf) ?? undefined,
			taskListHeaderExpanded: this.isTaskListHeaderExpanded,
			projectCategoryFilter: this.projectCategoryFilter ?? undefined,
		};
	}

	async setState(state: unknown): Promise<void> {
		const viewState = parseViewState(state);
		this.selectedProject = viewState.selectedProject ?? null;
		this.openedTaskPath = viewState.openedTaskPath ?? null;
		this.activeTaskFilterTab = viewState.activeTaskFilterTab ?? 'core';
		this.taskSearchQuery = viewState.taskSearchQuery ?? '';
		this.taskSearchInputValue =
			viewState.taskSearchInputValue ?? this.taskSearchQuery;
		this.previewLeaf =
			(viewState.previewLeafId
				? this.findLeafById(viewState.previewLeafId)
				: null) ?? null;
		this.isTaskListHeaderExpanded =
			viewState.taskListHeaderExpanded ?? false;
		this.projectCategoryFilter = viewState.projectCategoryFilter ?? null;
		if (this.startupRefresh) {
			// 启动窗口：等 onOpen 那首轮跑完（不再叠全扫），随后按刚应用的
			// viewState 对齐一次（缓存已热，成本是命中态重算）。
			const pending = this.startupRefresh;
			this.startupRefresh = null;
			await pending.catch(() => undefined);
			void this.refreshFromVaultChange();
		} else {
			await this.refreshFromVaultChange();
		}
	}

	async refreshFromVaultChange(): Promise<void> {
		return refreshFromVaultChange(this);
	}

	async handleSettingsChange(): Promise<void> {
		// 先切外观类再刷新：设置广播的唯一接缝（[[Plan-20261116-183314]] E1）。
		this.applyAppearanceStyle();
		await this.refreshFromVaultChange();
	}

	/**
	 * 跟随 TaskView / 四象限的外观档位（同一份 `appearanceStyle`）。
	 * 类挂在 `contentEl`：`render()` 只清子节点，不摘根类，重绘后主题自然保留。
	 */
	applyAppearanceStyle(): void {
		applyTasksCenterAppearance(
			this.contentEl,
			this.getTasksCenterAppearanceMode(),
			this.getAppearanceStyle(),
		);
	}

	async loadProjects(preferredProject?: string | null): Promise<void> {
		return loadProjects(this, preferredProject);
	}

	/**
	 * 给用户展示 / 供用户点选的项目集合（按 `projectCategoryFilter` 派生）。
	 * 与「按项目名查数据」用的全量 `this.projects` 严格区分。
	 */
	public getVisibleProjects(): ProjectFolderEntry[] {
		return filterProjectsByCategory(
			this.projects,
			this.projectCategoryByName,
			this.projectCategoryFilter,
		);
	}

	/**
	 * 切换分类筛选：纯展示层过滤，只有「选中项目被筛掉」这一种情况才真的切项目。
	 */
	public async setProjectCategoryFilter(next: string | null): Promise<void> {
		if (next === this.projectCategoryFilter) {
			return;
		}

		this.projectCategoryFilter = next;
		const visible = this.getVisibleProjects();
		const firstVisible = visible[0];
		if (!firstVisible) {
			this.render();
			return;
		}

		if (!visible.some((project) => project.name === this.selectedProject)) {
			await this.selectProject(firstVisible.name);
			return;
		}

		this.render();
	}

	async selectProject(
		projectName: string,
		options: {
			resetTaskListScroll?: boolean;
			resetCollapsedSubtasks?: boolean;
		} = {},
	): Promise<void> {
		return selectProject(this, projectName, options);
	}

	async loadTasks(projectName: string): Promise<void> {
		return loadTasks(this, projectName);
	}

	/**
	 * 只重算指定项目的未完成角标（不触碰任务列表）。
	 * 用于「改动的不是当前项目」这类定向刷新，避免整库重扫 + 任务列表重载。
	 */
	async refreshProjectIncompleteCounts(
		projectNames: readonly string[],
	): Promise<void> {
		return refreshProjectIncompleteCountsFn(this, projectNames);
	}

	/**
	 * 延迟渲染 loading 态：加载在 `LOADING_RENDER_DELAY_MS` 内完成时不会产生
	 * 这一次额外的全量 DOM 重建，也避免项目列表闪一下。
	 */
	scheduleLoadingRender(): void {
		if (this.loadingRenderTimer !== null) {
			return;
		}

		this.loadingRenderTimer = window.setTimeout(() => {
			this.loadingRenderTimer = null;
			this.render();
		}, LOADING_RENDER_DELAY_MS);
	}

	cancelLoadingRender(): void {
		if (this.loadingRenderTimer !== null) {
			window.clearTimeout(this.loadingRenderTimer);
			this.loadingRenderTimer = null;
		}
	}

	public render(): void {
		// 回退只有一个入口：任何路径（setState / 设置变更 / 角标切换 / 交互）
		// 只要激活项已不可见，都在这里落到可见首项。
		this.syncActiveTaskFilterTab();
		this.outlinkPopover?.close();
		this.taskStatusChecklistPopover?.close();
		this.taskSearchInputEl = null;
		this.taskSearchCountEl = null;
		this.taskFilterCountsCache = null;
		this.projectListScrollTop = captureProjectListScrollTop(
			this.contentEl,
			this.projectListScrollTop,
		);
		this.taskListScrollTop = captureTaskListScrollTop(
			this.contentEl,
			this.taskListScrollTop,
		);
		const root = this.contentEl;
		root.empty();

		const shellEl = root.createDiv({ cls: 'ioto-tasks-center__shell' });
		if (this.isCompactLayout) {
			this.renderCompactProjectSwitcher(shellEl);
		}

		const viewEl = shellEl.createDiv({ cls: 'ioto-tasks-center' });
		if (this.isCompactLayout) {
			viewEl.addClass('ioto-tasks-center--compact');
		}
		const projectsPane = viewEl.createDiv({
			cls: 'ioto-tasks-center__pane ioto-tasks-center__pane--projects',
		});
		const tasksPane = viewEl.createDiv({
			cls: 'ioto-tasks-center__pane ioto-tasks-center__pane--tasks',
		});

		this.renderProjectsPane(projectsPane);
		this.renderTasksPane(tasksPane);
	}

	private renderProjectsPane(container: HTMLElement): void {
		renderProjectsPane(this, container);
	}

	showProjectContextMenu(
		event: MouseEvent,
		project: ProjectFolderEntry,
	): void {
		showProjectContextMenu(this, event, project);
	}

	async openProjectSpecByProject(project: ProjectFolderEntry): Promise<void> {
		return openProjectSpecByProjectFn(this, project);
	}

	/**
	 * 项目右键「编辑分类」：算候选 → picker → 写盘 → 收尾（[[Plan-20261205-121037]] S3）。
	 * 写盘与 Notice 在 changeProjectCategory 里，这里只负责编排与筛选态回退。
	 */
	async openProjectCategoryPicker(project: ProjectFolderEntry): Promise<void> {
		const options = buildCategoryPickerOptions(
			this.getProjectCategoryOptions(),
			[...this.projectCategoryByName.values()],
		);
		const pick = await new ProjectCategoryPickerModal(this.app, options).pick();
		const plan = planCategoryChange(pick);
		if (!plan) {
			return;
		}

		const changed = await changeProjectCategory(
			this.app,
			this.getTasksRootPath(),
			project.name,
			plan,
			(category) => this.addProjectCategoryOption(category),
		);
		if (!changed) {
			return;
		}

		await this.refreshFromVaultChange();
		// 分类筛选态下把项目改到别的分类会让它从当前筛选里消失；确有空态则回退全部分类
		// （Research §6 #5 默认口径）。
		if (
			this.projectCategoryFilter !== null &&
			!this.getVisibleProjects().some((candidate) => candidate.name === project.name)
		) {
			await this.setProjectCategoryFilter(null);
		}
	}

	async triggerBatchCreateFromTemplate(): Promise<void> {
		return triggerBatchCreateFromTemplate(this);
	}

	private async executeBatchCreate(
		template: BatchTaskTemplate,
		prefix: string,
		suffix: string,
		items: BatchTaskItem[],
	): Promise<void> {
		return executeBatchCreate(this, template, prefix, suffix, items);
	}

	renderTasksPane(container: HTMLElement): void {
		renderTasksPaneFn(this, container);
	}

	isTaskSearchInline(): boolean {
		return this.getTaskSearchEntryMode() === 'inline';
	}

	/**
	 * 移动端判定：手机端宽度必然 ≤ 720，与既有 `isCompactLayout` 一致；
	 * 桌面把面板拖窄时同样缺空间，一起生效更符合"省空间"的初衷。
	 */
	public isMobileTaskListLayout(): boolean {
		return isMobileTaskListLayoutFn(this);
	}

	public toggleTaskListHeaderExpanded(): void {
		toggleTaskListHeaderExpandedFn(this);
	}

	/**
	 * 只切换现有 DOM 的 class 与图标，不触发 `render()`，
	 * 避免滚动位置跳动与搜索框失焦。
	 */
	public applyTaskListHeaderCollapsed(): void {
		applyTaskListHeaderCollapsedFn(this);
	}

	renderTaskSearchRow(container: HTMLElement): void {
		renderTaskSearchRowFn(this, container);
	}

	/**
	 * 只重绘任务列表，不触碰搜索行与 header —— 保证输入过程中焦点与输入法 composition 不中断。
	 */
	public renderTaskListIncremental(): void {
		renderTaskListIncrementalFn(this);
	}

	public setTaskSearchQuery(value: string): void {
		setTaskSearchQueryFn(this, value);
	}

	syncTaskSearchCount(): void {
		syncTaskSearchCountFn(this);
	}

	focusTaskSearch(): void {
		focusTaskSearchFn(this);
	}

	focusFirstTaskRow(): void {
		focusFirstTaskRowFn(this);
	}

	getTaskSearchSummary(): { matched: number; total: number } | null {
		return getTaskSearchSummaryFn(this);
	}

	getTaskSearchHit(taskPath: string): TaskSearchHit | null {
		return getTaskSearchHitFn(this, taskPath);
	}

	/**
	 * 任务列表实际展示的标题（[[Research-20261018-185512]] §2.2）。
	 * 设置关闭时剥离文件名开头的「项目名-」前缀；其余场景一律走原始 `title`，
	 * 保证 UpTask 候选、拖拽去重与搜索仍使用完整文件名。
	 */
	getTaskDisplayTitle(task: TaskFileEntry): string {
		return resolveTaskDisplayTitle(
			task,
			this.getShowProjectNameInTaskList(),
		);
	}

	public applyTaskSearch(tasks: TaskFileEntry[]): TaskFileEntry[] {
		return applyTaskSearchFn(this, tasks);
	}

	public getTaskFilterCounts(): Record<string, number> {
		return getTaskFilterCountsFn(this);
	}

	public getCustomTaskFilterProps(task: TaskFileEntry): Record<string, unknown> {
		const file = this.app.vault.getAbstractFileByPath(task.path);
		const fm =
			file instanceof TFile
				? this.app.metadataCache.getFileCache(file)?.frontmatter
				: undefined;
		return fm
			? { ...task.propertyValues, ...fm }
			: (task.propertyValues ?? {});
	}

	/**
	 * 当前可见的筛选标签（按注册表顺序）。所有渲染与列表查询的 tab 入口，
	 * 隐藏项据此「不产生 DOM」，而不是靠 CSS 藏起来。
	 */
	public getVisibleTaskFilterTabs(): Array<{
		key: TaskFilterTab;
		label: string;
	}> {
		const scopedCustomTabs = filterCustomTaskFilterTabsForProject(
			this.getCustomTaskFilterTabs(),
			this.selectedProject,
		);
		return resolveVisibleTaskFilterTabs(
			this.getHiddenTaskFilterTabs(),
			scopedCustomTabs,
		);
	}

	/**
	 * 激活项被隐藏时回退到可见列表首项。只在 `render()` 首行调用：
	 * setState 恢复、设置变更、角标切换、普通交互都汇入这一个出口。
	 */
	private syncActiveTaskFilterTab(): void {
		this.activeTaskFilterTab = resolveActiveTaskFilterTab(
			this.activeTaskFilterTab,
			this.getVisibleTaskFilterTabs(),
		);
	}

	public getTaskFilterSwitcherTexts(): TaskFilterSwitcherTexts {
		return getTaskFilterSwitcherTextsFn(this);
	}

	renderTaskRows(
		container: HTMLElement,
		tasks: TaskFileEntry[],
		activeTaskPath: string | null,
		directChildTasksByParentPath: ReadonlyMap<
			string,
			TaskFileEntry[]
		> | null,
	): void {
		renderTaskRowsFn(
			this,
			container,
			tasks,
			activeTaskPath,
			directChildTasksByParentPath,
		);
	}

	buildDirectChildTasksForCurrentProject(): Map<string, TaskFileEntry[]> {
		return buildDirectChildTasksForCurrentProjectFn(this);
	}

	bindTaskSubtaskPopover(
		badgeEl: HTMLElement,
		childTasks: TaskFileEntry[],
	): void {
		bindTaskSubtaskPopoverFn(this, badgeEl, childTasks);
	}

	bindTaskOutlinkPopover(
		badgeEl: HTMLElement,
		taskPath: string,
		category: TaskOutlinkCategory,
	): void {
		bindTaskOutlinkPopoverFn(this, badgeEl, taskPath, category);
	}

	bindTaskStatusChecklistPopover(
		badgeEl: HTMLElement,
		task: TaskFileEntry,
	): void {
		bindTaskStatusChecklistPopoverFn(this, badgeEl, task);
	}

	async openOutlinkFileInPreview(
		file: TFile,
		options?: { line?: number | null },
	): Promise<void> {
		return openOutlinkFileInPreviewFn(this, file, options);
	}

	queueOutlinkBadgeUpdate(taskPath: string): void {
		queueOutlinkBadgeUpdateFn(this, taskPath);
	}

	updateTaskOutlinkBadges(taskPath: string): void {
		updateTaskOutlinkBadgesFn(this, taskPath);
	}

	triggerTaskHoverPreview(
		event: MouseEvent,
		task: TaskFileEntry,
		rowEl: HTMLButtonElement,
	): void {
		triggerTaskHoverPreviewFn(this, event, task, rowEl);
	}

	shouldDeferVaultRefresh(): boolean {
		return shouldDeferVaultRefreshFn(this);
	}

	scheduleDeferredVaultRefresh(): void {
		scheduleDeferredVaultRefreshFn(this);
	}

	canCreateTask(): boolean {
		return canCreateTask(this);
	}

	canSwitchProjects(): boolean {
		return canSwitchProjectsFn(this);
	}

	public renderCompactProjectSwitcher(container: HTMLElement): void {
		renderCompactProjectSwitcherFn(this, container);
	}

	private canSearchTasks(): boolean {
		return SearchController.canSearchTasks(this);
	}

	shouldShowTaskSearchIcon(): boolean {
		return SearchController.shouldShowTaskSearchIcon(this);
	}

	toggleTaskSearchModal(): void {
		SearchController.toggleTaskSearchModal(this);
	}

	openTaskSearchModal(): void {
		SearchController.openTaskSearchModal(this);
	}

	closeTaskSearchModal(): void {
		SearchController.closeTaskSearchModal(this);
	}

	private applyTaskSearchQuery(): void {
		SearchController.applyTaskSearchQuery(this);
	}

	clearTaskSearch(): void {
		SearchController.clearTaskSearch(this);
	}

	handleTaskDragStart(
		event: DragEvent,
		task: TaskFileEntry,
		rowEl: HTMLButtonElement,
	): void {
		handleTaskDragStart(this, event, task, rowEl);
	}

	handleTaskDragOver(
		event: DragEvent,
		task: TaskFileEntry,
		rowEl: HTMLButtonElement,
	): void {
		handleTaskDragOver(this, event, task, rowEl);
	}

	handleTaskDragLeave(
		event: DragEvent,
		task: TaskFileEntry,
		rowEl: HTMLButtonElement,
	): void {
		handleTaskDragLeave(this, event, task, rowEl);
	}

	async handleTaskDrop(
		event: DragEvent,
		targetTask: TaskFileEntry,
		rowEl: HTMLButtonElement,
	): Promise<void> {
		return handleTaskDrop(this, event, targetTask, rowEl);
	}

	private setCurrentDropTarget(
		taskPath: string,
		invalid: boolean,
		rowEl: HTMLButtonElement,
	): void {
		setCurrentDropTarget(this, taskPath, invalid, rowEl);
	}

	clearTaskDragState(): void {
		clearTaskDragState(this);
	}

	private getTaskRowElements(): HTMLButtonElement[] {
		return getTaskRowElements(this);
	}

	private findTaskRowByPath(taskPath: string): HTMLButtonElement | null {
		return findTaskRowByPath(this, taskPath);
	}

	private async assignDraggedTaskToParent(
		draggedTaskPath: string,
		targetTask: TaskFileEntry,
		rowEl: HTMLButtonElement,
	): Promise<void> {
		await assignDraggedTaskToParent(
			this,
			draggedTaskPath,
			targetTask,
			rowEl,
		);
	}

	handleRemoveUpTaskDragOver(
		event: DragEvent,
		dropZoneEl: HTMLDivElement,
	): void {
		handleRemoveUpTaskDragOver(this, event, dropZoneEl);
	}

	handleRemoveUpTaskDragLeave(
		event: DragEvent,
		dropZoneEl: HTMLDivElement,
	): void {
		handleRemoveUpTaskDragLeave(this, event, dropZoneEl);
	}

	async handleRemoveUpTaskDrop(
		event: DragEvent,
		dropZoneEl: HTMLDivElement,
	): Promise<void> {
		await handleRemoveUpTaskDrop(this, event, dropZoneEl);
	}

	private clearCurrentTaskDropTargetClasses(): void {
		clearCurrentTaskDropTargetClasses(this);
	}

	private async removeDraggedTaskParent(
		draggedTaskPath: string,
	): Promise<void> {
		await removeDraggedTaskParent(this, draggedTaskPath);
	}

	getAddTaskButtonLabel(): string {
		return getAddTaskButtonLabel(this);
	}

	getAddTaskButtonTooltip(): string {
		return getAddTaskButtonTooltip(this);
	}

	canCreateProject(): boolean {
		return canCreateProjectFn(this);
	}

	getAddProjectButtonLabel(): string {
		return getAddProjectButtonLabelFn(this);
	}

	async handleCreateProject(): Promise<void> {
		return handleCreateProject(this);
	}

	async showTaskCreationMenu(
		event: MouseEvent,
		options?: { shiftKey?: boolean },
	): Promise<void> {
		return showTaskCreationMenuFn(this, event, options);
	}

	private async handleCreateTask(type: TaskCreationType): Promise<void> {
		return handleCreateTask(this, type);
	}

	async handleCreateSubtask(
		parentTask: TaskFileEntry,
		type: TaskCreationType,
	): Promise<void> {
		return handleCreateSubtask(this, parentTask, type);
	}

	private async applyCreatedTaskSettings(
		file: TFile,
		settings: { priority: TaskPriorityValue | null; starred: boolean },
	): Promise<void> {
		return applyCreatedTaskSettings(this, file, settings);
	}

	clearDeferredVaultRefreshState(): void {
		clearDeferredVaultRefreshStateFn(this);
	}

	public startResizeObserver(): void {
		startResizeObserverFn(this);
	}

	public stopResizeObserver(): void {
		stopResizeObserverFn(this);
	}

	renderTaskTabs(container: HTMLElement): void {
		renderTaskTabsFn(this, container);
	}

	getTasksForActiveTab(): TaskFileEntry[] {
		return getTasksForActiveTabFn(this);
	}

	getVisibleTasks(): TaskFileEntry[] {
		return getVisibleTasksFn(this);
	}

	getTaskPresentationSections(tasks: TaskFileEntry[]) {
		return getTaskPresentationSectionsFn(this, tasks);
	}

	isTaskGroupCollapsed(sectionKey: string): boolean {
		return isTaskGroupCollapsedFn(this, sectionKey);
	}

	isProjectGroupCollapsed(groupKey: string): boolean {
		return isProjectGroupCollapsedFn(this, groupKey);
	}

	toggleTaskGroupCollapsed(sectionKey: string): void {
		toggleTaskGroupCollapsedFn(this, sectionKey);
	}

	toggleProjectGroupCollapsed(groupKey: string): void {
		toggleProjectGroupCollapsedFn(this, groupKey);
	}

	isSubtasksCollapsed(taskPath: string): boolean {
		return isSubtasksCollapsedFn(this, taskPath);
	}

	toggleSubtasksCollapsed(taskPath: string): void {
		toggleSubtasksCollapsedFn(this, taskPath);
	}

	toggleBatchEditMode(): void {
		toggleBatchEditModeFn(this);
	}

	toggleTaskSelected(taskPath: string): void {
		toggleTaskSelectedFn(this, taskPath);
	}

	getSelectedTasks(): TaskFileEntry[] {
		return getSelectedTasksFn(this);
	}

	selectAllVisibleTasks(): void {
		selectAllVisibleTasksFn(this);
	}

	clearSelection(): void {
		clearSelectionFn(this);
	}

	syncCollapsedTaskGroups(
		sections: Array<{ key: string; label: string | null }>,
	): void {
		syncCollapsedTaskGroupsFn(this, sections);
	}

	syncCollapsedProjectGroups(sections: Array<{ groupKey: string }>): void {
		syncCollapsedProjectGroupsFn(this, sections);
	}

	getTaskListDescription(): string {
		return getTaskListDescriptionFn(this);
	}

	showProjectPresentationMenu(event: MouseEvent): void {
		showProjectPresentationMenu(this, event);
	}

	public showTaskPresentationMenu(event: MouseEvent): void {
		showTaskPresentationMenu(this, event);
	}

	showTaskPriorityMenu(event: MouseEvent, task: TaskFileEntry): void {
		showTaskPriorityMenu(this, event, task);
	}

	showTaskSubtaskTypeMenu(
		event: MouseEvent,
		parentTask: TaskFileEntry,
		enabledTypes: TaskCreationType[],
	): void {
		showTaskSubtaskTypeMenu(this, event, parentTask, enabledTypes);
	}

	renderTaskFilterEmptyState(container: HTMLElement): void {
		renderTaskFilterEmptyStateFn(this, container);
	}

	renderTaskSearchEmptyState(container: HTMLElement): void {
		renderTaskSearchEmptyStateFn(this, container);
	}

	renderState(
		container: HTMLElement,
		title: string,
		description: string,
		stateClass: 'is-empty' | 'is-loading',
	): void {
		renderStateFn(this, container, title, description, stateClass);
	}

	private getCachedTaskPath(projectName: string): string | null {
		return getCachedTaskPath(this, projectName);
	}

	async openTaskFile(
		task: TaskFileEntry,
		options?: {
			target?: TaskOpenTarget;
		},
	): Promise<void> {
		return openTaskFileFn(this, task, options);
	}

	async openTaskFileAtChecklist(
		taskPath: string,
		item: IncompleteChecklistItem,
	): Promise<void> {
		return openTaskFileAtChecklistFn(this, taskPath, item);
	}

	async updateTaskPriority(
		task: TaskFileEntry,
		priority: TaskPriorityValue,
	): Promise<void> {
		return updateTaskPriority(this, task, priority);
	}

	async clearTaskPriority(task: TaskFileEntry): Promise<void> {
		return clearTaskPriority(this, task);
	}

	async updateTaskStarred(task: TaskFileEntry): Promise<void> {
		return updateTaskStarred(this, task);
	}

	async clearTaskStarred(task: TaskFileEntry): Promise<void> {
		return clearTaskStarred(this, task);
	}

	async confirmAndDeleteTask(task: TaskFileEntry): Promise<void> {
		return confirmAndDeleteTask(this, task);
	}

	async renameTask(task: TaskFileEntry): Promise<void> {
		return renameTask(this, task);
	}

	async openFileInPreview(
		file: TFile,
		options?: {
			cursorOffset?: number | null;
			line?: number | null;
			force?: boolean;
		},
	): Promise<void> {
		return openFileInPreviewFn(this, file, options);
	}

	getActiveTaskPath(): string | null {
		return getActiveTaskPathFn(this);
	}

	getPreviewLeafFilePath(): string | null {
		return getPreviewLeafFilePathFn(this);
	}

	public activatePreviewLeaf(): void {
		activatePreviewLeafFn(this);
	}

	ensurePreviewLeaf(): WorkspaceLeaf {
		return ensurePreviewLeafFn(this);
	}

	isLeafAvailable(targetLeaf: WorkspaceLeaf): boolean {
		return isLeafAvailable(this, targetLeaf);
	}

	findReusablePreviewLeaf(): WorkspaceLeaf | null {
		return findReusablePreviewLeafFn(this);
	}

	findLeafByFilePath(filePath: string): WorkspaceLeaf | null {
		return findLeafByFilePath(this, filePath);
	}

	/** 共享打开模块的「打开中」钩子：驱动 is-opening 行样式。 */
	onOpeningChange(path: string | null): void {
		this.openingTaskPath = path;
		this.render();
	}

	/** 共享打开模块的「已打开」钩子：维护项目级最近打开记忆。 */
	onTaskOpened(path: string): void {
		if (this.selectedProject) {
			this.lastOpenedTaskByProject.set(this.selectedProject, path);
		}
	}

	private findLeafById(leafId: string): WorkspaceLeaf | null {
		return findLeafById(this, leafId);
	}
}
