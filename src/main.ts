import {
	MarkdownView,
	Notice,
	Platform,
	Plugin,
	TFile,
	type EventRef,
	type Menu,
	type Workspace,
	type WorkspaceLeaf,
	type WorkspaceWindow,
} from 'obsidian';
import { t } from './lang/helpter';
import { restoreMacWindowButtons } from './ui/macos-window-buttons';
import {
	resolvePriorityFromSources,
	resolveStarredFromSources,
} from './tasks-center/data';
import {
	invalidateTaskFileFields,
	hydrateTaskFileCache,
	isTaskFileCacheDirty,
	serializeTaskFileCache,
} from './tasks-center/task-file-cache';
import {
	getTaskFileCachePath,
	readCacheShard,
	writeCacheShard,
} from './tasks-center/task-file-cache-persist';
import {
	hydrateNoteBodyCache,
	isNoteBodyCacheDirty,
	serializeNoteBodyCache,
} from './tasks-center/note-body-cache';
import { getNoteBodyCachePath } from './tasks-center/note-body-cache-persist';
import { isPathInsideRoot } from './tasks-center/task-path';
import { PROJECT_METADATA_FILE_NAME } from './tasks-center/project-metadata';
import { VAULT_REFRESH_DEBOUNCE_MS } from './views/tasks-center/constants';
import { normalizeDateTaskDateFormat } from './tasks-center/date-task-format';
import {
	canConvertSelectedTextToSubtask,
	convertSelectedTextToSubtask,
} from './tasks-center/selected-text-subtask';
import {
	type TaskCreationType,
	type TaskTemplateConfig,
	normalizeTaskTemplateConfigMap,
} from './tasks-center/task-template-config';
import {
	DEFAULT_SETTINGS,
	IOTOTasksCenterSettingTab,
	type IOTOTasksCenterSettings,
	type ProjectListGroupMode,
	type ProjectListSortMode,
	type TaskFileLinkViewMode,
	type TaskLinkBadgeBackgroundMode,
	type TaskListCustomSortDirection,
	type TaskListGroupMode,
	type TaskListSortMode,
	type TaskListTimeFilter,
	type TaskSearchEntryMode,
	type TaskViewAppearanceStyle,
	type TaskViewExportOptions,
	type TaskViewExportWidthMode,
	type TasksCenterAppearanceMode,
	normalizeConfiguredInputRootPath,
	normalizeConfiguredOutcomeRootPath,
	normalizeCustomThemesFolder,
	normalizeConfiguredOutputRootPath,
	normalizeConfiguredTasksRootPath,
	normalizeEnabledTaskCreationTypes,
	normalizeExportImageFixedWidth,
	normalizeExportImageScale,
	normalizeExportImageWidthMode,
	normalizeProjectCategoryOptions,
	normalizeProjectListGroupMode,
	normalizeProjectListSortMode,
	normalizeRecentTaskCount,
	normalizeTaskFileLinkView,
	normalizeTaskLinkBadgeBackgroundMode,
	normalizeTaskListCustomSortDirection,
	normalizeTaskListCustomSortProperty,
	normalizeTaskListSortMode,
	normalizeTaskSearchEntryMode,
	normalizeTaskViewAppearanceStyleOnLoad,
	revalidateThemeSelection as resolveThemeSelectionRevalidation,
	normalizeTasksCenterAppearanceMode,
} from './settings';
import { CustomThemeLoader } from './custom-themes/loader';
import {
	DEFAULT_CUSTOM_THEMES_FOLDER,
	type CustomThemeManifest,
} from './custom-themes/schema';
import { customThemeRegistry } from './custom-themes/registry';
import { normalizeHiddenTaskFilterTabs } from './views/task-filter-tabs';
import { normalizeCustomTaskFilterTabs } from './views/task-custom-filter';
import type { CustomTaskFilterTabConfig } from './settings-types';
import {
	type BatchTemplateConfig,
	normalizeBatchTemplateConfig,
} from './tasks-center/batch-task-template';
import {
	type EntryTemplateConfig,
	normalizeEntryTemplateConfig,
} from './tasks-center/task-entry-template';
import { isTaskNoteFile, buildTaskNoteMenu } from './tasks-center/task-note-menu';
import {
	canBindLinkedTaskFile,
	canRunLinkedSelectionCommand,
	canUnbindLinkedTask,
	executeLinkedTaskCommand,
	extractActiveSelection,
	type LinkedTaskCommandContext,
	type LinkedTaskCommandId,
} from './tasks-center/linked-task-actions';
import {
	executeNoteLinkCommand,
	resolveCursorNoteLinkKind,
	type NoteLinkCommandContext,
	type NoteLinkCommandId,
} from './tasks-center/note-link-actions';
import {
	appendEditorFileLinkMenuItems,
	appendLinkedTaskEditorMenuItems,
} from './tasks-center/editor-context-menu';
import {
	appendFileLinkMenuItems,
	executeFileLinkCommand,
	resolveFileLinkMenuFile,
	type FileLinkCommandContext,
	type FileLinkCommandId,
} from './tasks-center/file-link-actions';
import {
	appendWebSourceMenuItems,
	getActiveWebViewer,
	getWebViewerFromLeaf,
	readWebPageUrl,
	runWebSourceAction,
	type WebSourceActionContext,
	type WebSourceCommandId,
} from './tasks-center/web-source-actions';
import {
	runClipboardExternalAction,
	type ClipboardSourceCommandId,
} from './tasks-center/clipboard-source-actions';
import {
	appendPdfSelectionMenuItems,
	capturePdfSelectionSnapshots,
	clearPdfSelectionSnapshotAtTarget,
	getActivePdfView,
	getPdfViewFromLeaf,
	runPdfSourceAction,
	type PdfSourceActionContext,
	type PdfSourceCommandId,
} from './tasks-center/pdf-source-actions';
import {
	LinkedTaskIconManager,
	registerLinkedTaskIcon,
} from './ui/linked-task-icon';
import { moveTaskNoteToProject } from './tasks-center/task-note-project-move';
import { markAllTasksDoneInMarkdown } from './tasks-center/mark-all-tasks-done';
import {
	IOTO_TASKS_CENTER_VIEW_TYPE,
	IOTOTasksCenterView,
} from './views/iotoTasksCenterView';
import {
	IOTO_PROJECT_CENTER_VIEW_TYPE,
	IOTOProjectCenterView,
} from './views/iotoProjectCenterView';
import {
	IOTO_TASK_VIEW_TYPE,
	IOTOTaskView,
} from './views/iotoTaskView';
import { IOTOPriorityQuadrantView } from './views/priorityQuadrantView';
import { IOTO_PRIORITY_QUADRANT_VIEW_TYPE } from './views/quadrant/constants';
import { IOTOPeriodTraceView } from './views/period-trace/periodTraceView';
import { IOTO_PERIOD_TRACE_VIEW_TYPE } from './views/period-trace/constants';
import { probeEmbeddedEditorSupport } from './views/ioto-task/embedded-editor';
import { readClipboardText } from './views/ioto-task/clipboard-read';
import {
	createFoldStorage,
	pruneContinuationFolds,
	renameContinuationFolds,
	resolveAppId,
} from './views/ioto-task/task-view-fold-store';
import {
	pruneSearchQueries,
	renameSearchRecord,
} from './views/ioto-task/task-view-search-store';
import { installItemControlBridge } from './views/ioto-task/item-control-bridge';
import {
	IOTO_TASK_VIEW_HOVER_SOURCE_ID,
	IOTO_TASKS_CENTER_TASK_HOVER_SOURCE_ID,
} from './views/task-hover-preview';
import { openShortcutHelpModal } from './ui/shortcutHelpModal';
import {
	openTaskLinksFromSettings,
	openTaskLinksFromView,
} from './views/tasks-center/task-links-entry';
// 设置更新实现（update* 薄封装转发，保持插件 public 方法语义不变）
import {
	resolveExportOptions,
	updateAppearanceStyle,
	updateBatchTemplateConfig,
	updateColorTaskTitleByPriority,
	updateDateTaskDateFormat,
	updateEnabledTaskCreationTypes,
	updateEntryTemplateConfig,
	updateExportImageFixedWidth,
	updateExportImageScale,
	updateExportImageWidthMode,
	updateExportImageWithFooter,
	updateExportImageWithHeader,
	updateInputRootPath,
	updateMobileSectionActionsVisible,
	updateCustomThemesFolder,
	type CustomThemeFolderUpdateResult,
	updateOutcomeRootPath,
	updateOutputRootPath,
	updateProjectListGroupMode,
	updateProjectListSortMode,
	updateRecentTaskCount,
	updateShowTaskHierarchy,
	updateShowTaskInputOutlinkCount,
	updateShowTaskNoteCoreMenu,
	updateShowTaskNotePriorityMenu,
	updateShowTaskOutlinkCounts,
	updateShowTaskOutcomeOutlinkCount,
	updateShowTaskOutputOutlinkCount,
	updateShowTaskPriority,
	updateShowProjectNameInTaskList,
	updateShowTaskSubtaskCount,
	updateShowTaskViewDeleteButtonOnDesktop,
	updateShowTaskViewShortcutHelpButton,
	updateShowViewToggleButton,
	updateTaskFileLinkView,
	updateTaskLinkBadgeBackgroundMode,
	updateTaskListCustomSortDirection,
	updateTaskListCustomSortProperty,
	updateTaskListSortMode,
	updateTaskListGroupMode,
	updateTaskListTimeFilter,
	updateTaskSearchEntryMode,
	updateTaskTemplateConfig,
	updateTasksCenterAppearanceMode,
	updateTasksRootPath,
	updateUseIOTOTaskViewAsDefault,
	addProjectCategoryOption,
	renameProjectCategoryOption,
	removeProjectCategoryOption,
	setProjectHidden,
	updateHiddenTaskFilterTabs,
	updateCustomTaskFilterTabs,
} from './settings-updaters';
// 视图路由 / 激活实现
import {
	activateIOTOProjectCenterView,
	activateIOTOTasksCenterView,
	activatePeriodTraceView,
	activatePriorityQuadrantView,
	appendTaskViewMenuItems,
	getTasksCenterView,
	openFileAsIOTOTask,
	resolveTaskViewToggleDirection,
	setLeafToMarkdown,
	toggleTaskViewForLeaf,
} from './task-view-routing';
// 视图切换悬浮按钮（[[Plan-20261019-190001]]）
import {
	type FloatingToggleHost,
	removeFloatingToggles,
	syncFloatingToggles,
} from './view-toggle-button';

export default class IOTOTasksCenter extends Plugin {
	settings!: IOTOTasksCenterSettings;
	/** IOTOTask 视图是否支持内联编辑（onload 时做一次能力探测，失败则降级） */
	private supportsInlineEdit = false;
	private vaultRefreshTimer: number | null = null;
	/** metadataCache.resolve 的时段轨迹专用防抖句柄（补「链接解析完成」这一拍）。 */
	private periodTraceResolveTimer: number | null = null;
	private pendingFullRefresh = false;
	private readonly pendingProjectRefreshes = new Set<string>();
	/** 悬浮按钮同步的一帧合并句柄（[[Plan-20261019-190001]] §3.8）。 */
	private toggleSyncFrame: number | null = null;
	/** onLayoutReady 回调可能晚于 onunload 到达（禁用/重载），用它摘掉迟到注册。 */
	private unloaded = false;
	/** 非任务笔记 ↔ 任务文件绑定：标签页标题区图标管理器（[[Plan-20261217-213823]] §4.5）。 */
	private linkedTaskIconManager: LinkedTaskIconManager | null = null;
	/** 非任务笔记 ↔ 任务文件绑定：popout 等主工作区之外的工作区集合。 */
	private readonly popoutWorkspaces = new Set<Workspace>();
	/** Web viewer 标签页 `⋯` 菜单：popout workspace → leaf-menu 监听 ref。 */
	private readonly popoutLeafMenuRefs = new Map<Workspace, EventRef>();

	/** PDF 选区快照文档监听：各 window document → 清理函数（[[Plan-20261230-103932]] S2）。 */
	private readonly pdfSelectionDocCleanups = new Map<Document, () => void>();
	/** 解析缓存持久化接线（[[Plan-20261127-142715]] §P0-1-3）。 */
	private taskFileCacheShardPath: string | null = null;
	private taskFileCacheFlushTimer: number | null = null;
	private taskFileCacheDiskSignature: string | null = null;
	/** 正文缓存持久化接线（[[Plan-20261220-094712]] M4）。 */
	private noteBodyCacheShardPath: string | null = null;
	private noteBodyCacheFlushTimer: number | null = null;
	private noteBodyCacheDiskSignature: string | null = null;
	/** 自定义主题扫描 / 注入 / 热更新（[[Plan-20261229-194827]] S4）。 */
	customThemeLoader: CustomThemeLoader | null = null;
	/** 主题表是否已就绪（onLayoutReady 首扫完成后才允许判回落，[[Plan-20261229-203621]] S1）。 */
	private themesReady = false;

	async onload() {
		this.customThemeLoader = new CustomThemeLoader(
			this.app,
			this,
			() => this.settings?.customThemesFolder ?? DEFAULT_CUSTOM_THEMES_FOLDER,
		);
		this.customThemeLoader.attach();
		// 启动期 vault 文件表尚未建立：只加载设置，不做主题归一化/不落盘。
		await this.loadSettings();
		this.customThemeLoader.setOnThemesChanged(() =>
			this.handleCustomThemesChanged(),
		);
		// 首扫与主题选择复验推迟到布局就绪；不能在 onload 里 await layoutReady（会与 vault.load 互锁）。
		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) {
				return;
			}
			void this.initialThemeScan();
		});
		this.supportsInlineEdit = probeEmbeddedEditorSupport(this.app);
		this.registerHoverLinkSource(IOTO_TASKS_CENTER_TASK_HOVER_SOURCE_ID, {
			display: 'IOTO Tasks Center',
			defaultMod: true,
		});
		// IOTO Task View 里卡片正文 / Section markdown 的双链也走核心 hover 预览
		// （[[Plan-20261004-004408]] §3.2 ②）。
		this.registerHoverLinkSource(IOTO_TASK_VIEW_HOVER_SOURCE_ID, {
			display: 'IOTO Task View',
			defaultMod: true,
		});
		this.registerView(
			IOTO_TASKS_CENTER_VIEW_TYPE,
			(leaf) =>
				new IOTOTasksCenterView(
					leaf,
					() => this.settings.tasksRootPath,
					() => this.settings.projectListSortMode,
					() => this.settings.projectListGroupMode,
					() => this.settings.taskListSortMode,
					() => this.settings.taskListGroupMode,
					() => this.settings.showTaskHierarchy,
					() => this.settings.showTaskPriority,
					() => this.settings.colorTaskTitleByPriority,
					() => this.settings.inputRootPath,
					() => this.settings.outputRootPath,
					() => this.settings.outcomeRootPath,
					() => this.settings.showTaskSubtaskCount,
					() => this.settings.taskLinkBadgeBackgroundMode,
					() => this.settings.showTaskOutlinkCounts,
					() => this.settings.showTaskInputOutlinkCount,
					() => this.settings.showTaskOutputOutlinkCount,
					() => this.settings.showTaskOutcomeOutlinkCount,
					() => this.settings.hiddenProjectNames,
					() => this.settings.enabledTaskCreationTypes,
					(sortMode) => this.updateProjectListSortMode(sortMode),
					(groupMode) => this.updateProjectListGroupMode(groupMode),
					(sortMode) => this.updateTaskListSortMode(sortMode),
					(groupMode) => this.updateTaskListGroupMode(groupMode),
					(show) => this.updateShowTaskHierarchy(show),
					(show) => this.updateShowTaskPriority(show),
					() => this.settings.taskListTimeFilter,
					(filter) => this.updateTaskListTimeFilter(filter),
					(type) => this.settings.taskTemplateConfigs[type],
					() => this.settings.dateTaskDateFormat,
					(projectName, hidden) =>
						this.setProjectHidden(projectName, hidden),
					() => this.settings.batchTemplateConfig,
					() => this.settings.taskSearchEntryMode,
					() => this.settings.useIOTOTaskViewAsDefault,
					() => this.settings.projectCategoryOptions,
					(category) => this.addProjectCategoryOption(category),
					() => this.settings.showProjectNameInTaskList,
					() => this.settings.hiddenTaskFilterTabs,
					() => this.settings.appearanceStyle,
					() => this.settings.tasksCenterAppearanceMode,
					() => this.settings.taskListCustomSortProperty,
					() => this.settings.taskListCustomSortDirection,
					(property) =>
						this.updateTaskListCustomSortProperty(property),
					(direction) =>
						this.updateTaskListCustomSortDirection(direction),
					() => this.settings.customTaskFilterTabs,
					(ids) => this.updateHiddenTaskFilterTabs(ids),
					(configs) => this.updateCustomTaskFilterTabs(configs),
				),
		);
		this.registerView(
			IOTO_PROJECT_CENTER_VIEW_TYPE,
			(leaf) =>
				new IOTOProjectCenterView(
					leaf,
					() => this.settings.tasksRootPath,
					() => this.settings.hiddenProjectNames,
					(projectName, hidden) =>
						this.setProjectHidden(projectName, hidden),
					() => this.settings.projectCategoryOptions,
					(category) => this.addProjectCategoryOption(category),
					(oldName, newName) =>
						this.renameProjectCategoryOption(oldName, newName),
					(name) => this.removeProjectCategoryOption(name),
				),
		);
		this.registerView(
			IOTO_TASK_VIEW_TYPE,
			(leaf) =>
				new IOTOTaskView(
					leaf,
					() => this.supportsInlineEdit,
					() => this.settings.appearanceStyle,
					() => this.settings.recentTaskCount,
					() => this.resolveExportOptions(),
					() => this.settings.entryTemplateConfig,
					() => this.settings.tasksRootPath,
					(config) => this.updateEntryTemplateConfig(config),
					() => this.settings.showTaskViewDeleteButtonOnDesktop,
					() => this.settings.mobileSectionActionsVisible,
					() => ({
						mode: this.settings.taskFileLinkView,
						tasksRootPath: this.settings.tasksRootPath,
					}),
					(path) => this.openTaskLinksForPath(path),
					(style) => void this.updateAppearanceStyle(style),
					(file: TFile) =>
						moveTaskNoteToProject(
							this.app,
							this.settings.tasksRootPath,
							file,
							this.settings.hiddenProjectNames,
							this.settings.outcomeRootPath,
						),
				),
		);
		this.registerView(
			IOTO_PRIORITY_QUADRANT_VIEW_TYPE,
			(leaf) =>
				new IOTOPriorityQuadrantView(leaf, {
					getTasksRootPath: () => this.settings.tasksRootPath,
					getHiddenProjectNames: () =>
						this.settings.hiddenProjectNames,
					getShowTaskPriority: () =>
						this.settings.showTaskPriority,
					getColorTaskTitleByPriority: () =>
						this.settings.colorTaskTitleByPriority,
					getShowProjectNameInTaskList: () =>
						this.settings.showProjectNameInTaskList,
					getUseIOTOTaskViewAsDefault: () =>
						this.settings.useIOTOTaskViewAsDefault,
					getAppearanceStyle: () => this.settings.appearanceStyle,
					getEnabledTaskCreationTypes: () =>
						this.settings.enabledTaskCreationTypes,
					getTaskTemplateConfig: (type) =>
						this.settings.taskTemplateConfigs[type],
					getDateTaskDateFormat: () =>
						this.settings.dateTaskDateFormat,
				}),
		);
		this.registerView(
			IOTO_PERIOD_TRACE_VIEW_TYPE,
			(leaf) =>
				new IOTOPeriodTraceView(leaf, {
					getTasksRootPath: () => this.settings.tasksRootPath,
					getInputRootPath: () => this.settings.inputRootPath,
					getOutputRootPath: () => this.settings.outputRootPath,
					getOutcomeRootPath: () => this.settings.outcomeRootPath,
					getHiddenProjectNames: () =>
						this.settings.hiddenProjectNames,
					getAppearanceStyle: () => this.settings.appearanceStyle,
					getUseIOTOTaskViewAsDefault: () =>
						this.settings.useIOTOTaskViewAsDefault,
				}),
		);

		this.addCommand({
			id: 'itc-open-as-ioto-task',
			name: t('command.openAsIOTOTask'),
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (
					!file ||
					!isTaskNoteFile(file, this.settings.tasksRootPath)
				) {
					return false;
				}

				if (!checking) {
					void openFileAsIOTOTask(
						this.app,
						this.settings.tasksRootPath,
						file,
					);
				}

				return true;
			},
		});
		this.addCommand({
			id: 'itc-move-task-note-to-project',
			name: t('command.moveTaskNoteToProject'),
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (
					!file ||
					!isTaskNoteFile(file, this.settings.tasksRootPath) ||
					file.name === PROJECT_METADATA_FILE_NAME
				) {
					return false;
				}

				if (!checking) {
					void moveTaskNoteToProject(
						this.app,
						this.settings.tasksRootPath,
						file,
						this.settings.hiddenProjectNames,
						this.settings.outcomeRootPath,
					);
				}

				return true;
			},
		});
		this.addCommand({
			id: 'itc-open-as-markdown',
			name: t('command.openAsMarkdown'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view) {
					return false;
				}

				if (!checking) {
					void setLeafToMarkdown(view.leaf);
				}

				return true;
			},
		});
		// 单键双向切换（[[Discuss-20261008-214919]] 方案 A）：给已存在的两个方向配一个
		// 「状态感知」的合并键，执行路径 100% 复用 openFileAsIOTOTask / setLeafToMarkdown，
		// 不新增切换实现。保留原两条命令不动（避免丢用户已绑定的快捷键）。
		this.addCommand({
			id: 'itc-toggle-task-view',
			name: t('command.toggleTaskView'),
			checkCallback: (checking) => {
				const leaf = this.app.workspace.getMostRecentLeaf();
				if (!leaf) {
					return false;
				}

				const direction = resolveTaskViewToggleDirection(
					leaf,
					this.settings.tasksRootPath,
				);
				if (!direction) {
					return false;
				}

				if (!checking) {
					// 与悬浮按钮共用同一条执行路径（[[Plan-20261019-190001]] §3.3）。
					void toggleTaskViewForLeaf(
						this.app,
						this.settings.tasksRootPath,
						leaf,
					);
				}

				return true;
			},
		});
		this.addCommand({
			id: 'itc-toggle-mobile-section-actions',
			name: t('command.toggleMobileSectionActions'),
			// 仅手机出现在命令面板；平板 / 桌面返回 false（与 CSS 的 .is-phone 成对）。
			// 不判「当前是否 Task View」：这是全局显示模式，无视图时切换也应在下次打开时生效
			// （[[Plan-20261019-202817]] §3.6）。
			checkCallback: (checking) => {
				if (!Platform.isPhone) {
					return false;
				}

				if (!checking) {
					void this.toggleMobileSectionActions();
				}

				return true;
			},
		});
		// 任务链接浏览窗口（[[Plan-20261028-154638]] §3.8）：低频 → 命令面板，不占工具栏。
		// 判据用 getActiveFile + isTaskNoteFile，不用 getActiveViewOfType(MarkdownView)：
		// 任务笔记可能以 IOTOTask 视图打开，那样命令会整体失效。
		this.addCommand({
			id: 'itc-show-task-links',
			name: t('command.showTaskLinks'),
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (
					!file ||
					!isTaskNoteFile(file, this.settings.tasksRootPath)
				) {
					return false;
				}

				if (!checking) {
					openTaskLinksFromSettings(
						this.app,
						this.settings,
						file.path,
					);
				}

				return true;
			},
		});
		// 任务中心路径：认 openedTaskPath（最后一次在本项目打开的任务），
		// 不认 getActiveTaskPath()——后者会被预览叶当前文件改写。
		this.addCommand({
			id: 'itc-show-task-center-task-links',
			name: t('command.showTaskCenterTaskLinks'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTasksCenterView,
				);
				if (!view || !view.openedTaskPath) {
					return false;
				}

				if (!checking) {
					openTaskLinksFromView(view, view.openedTaskPath);
				}

				return true;
			},
		});
		this.addCommand({
			id: 'itc-add-task',
			name: t('command.addTask'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				// 仅当 Task View 为 active leaf 且可内联编辑时命令才可用；
				// 与工具栏「添加」按钮只读态 is-hidden 同口径（见 discuss 4.1/4.2 方案 A）。
				if (!view || !view.canAddTask()) {
					return false;
				}

				if (!checking) {
					view.triggerAddTask();
				}

				return true;
			},
		});
		// 剪贴板两条命令（[[Plan-20270101-173457]] S2）：任意视图可用，按活动叶双路径分派。
		this.addCommand({
			id: 'itc-create-task-from-clipboard',
			name: t('command.createTaskFromClipboard'),
			callback: () => {
				this.runClipboardCommand('itc-create-task-from-clipboard');
			},
		});
		// 同级任务互换（[[Plan-20261014-194115]] §4.6）：低频操作走命令面板，不加视图内键位
		// （用户可在「设置 → 快捷键」自绑）。门控与 canAddTask 同口径，另加「有同级目标」。
		this.addCommand({
			id: 'itc-swap-with-prev-task',
			name: t('command.swapWithPrevTask'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canSwapSelectedTask('prev')) {
					return false;
				}

				if (!checking) {
					void view.swapSelectedTask('prev');
				}

				return true;
			},
		});
		this.addCommand({
			id: 'itc-swap-with-next-task',
			name: t('command.swapWithNextTask'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canSwapSelectedTask('next')) {
					return false;
				}

				if (!checking) {
					void view.swapSelectedTask('next');
				}

				return true;
			},
		});
		// 条目 pin（[[Plan-20261022-200135]] S4）：纯视图语义，低频→命令面板，不占工具栏按钮位。
		this.addCommand({
			id: 'itc-toggle-task-pin',
			name: t('command.toggleTaskPin'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canToggleSelectedTaskPin()) {
					return false;
				}

				if (!checking) {
					void view.toggleSelectedTaskPin();
				}

				return true;
			},
		});
		// 创建任务副本：低频 → 命令面板；移动端的唯一入口（桌面另有右键菜单）。
		// 整块复制（任务行 + 续写区 + 子树），副本落在块尾（[[Plan-20261023-145916]] §5.4）。
		this.addCommand({
			id: 'itc-duplicate-task',
			name: t('command.duplicateTask'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canDuplicateTask()) {
					return false;
				}

				if (!checking) {
					void view.duplicateSelectedTask();
				}

				return true;
			},
		});
		// 跨任务文件搬运（[[Plan-20261031-205655]] §四.8）：低频操作只进命令面板 +
		// 卡片右键菜单，不占工具栏按钮位。无选中卡时返回 false → 命令不可见。
		this.addCommand({
			id: 'itc-move-task-to-file',
			name: t('command.moveTaskToFile'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canMoveSelectedTaskToFile()) {
					return false;
				}
				if (!checking) {
					view.promptMoveSelectedTaskToFile();
				}
				return true;
			},
		});
		// 主任务区标记（[[Plan-20261024-072014]] §4.7）：低频 → 命令面板，不占工具栏按钮位。
		// 无锚点（无选中 / 无编辑 / 无聚焦）时 `checkCallback` 返回 false → 命令不可见。
		this.addCommand({
			id: 'itc-toggle-primary-task-section',
			name: t('command.togglePrimaryTaskSection'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canTogglePrimarySection()) {
					return false;
				}

				if (!checking) {
					void view.toggleCurrentPrimarySection();
				}

				return true;
			},
		});
		// 低频操作走命令面板（不占工具栏按钮位，[[Discuss-20261006-223908]] §5.3）。
		this.addCommand({
			id: 'itc-insert-entry-template',
			name: t('command.insertEntryTemplate'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canInsertEntryTemplate()) {
					return false;
				}

				if (!checking) {
					void view.insertEntryTemplate();
				}

				return true;
			},
		});
		// 剪贴板两条命令（[[Plan-20270101-173457]] S2）：任意视图可用，按活动叶双路径分派。
		this.addCommand({
			id: 'itc-insert-entry-template-from-clipboard',
			name: t('command.insertEntryTemplateFromClipboard'),
			callback: () => {
				this.runClipboardCommand(
					'itc-insert-entry-template-from-clipboard',
				);
			},
		});
		// 基于选中卡的交付物使用条目模板（[[Plan-20261216-055711]]）：右键入口的命令化薄包装。
		// 网页来源 4 条命令（[[Plan-20261230-093510]] S3）：仅激活叶为 webviewer 时出现。
		// page 类额外要求有效 http(s) 网址；selection 类只门控到视图类型（选区异步）。
		this.addCommand({
			id: 'itc-create-task-from-web-page',
			name: t('command.createTaskFromWebPage'),
			checkCallback: (checking) => {
				const active = getActiveWebViewer(this.app, [
					...this.popoutWorkspaces,
				]);
				if (!active || readWebPageUrl(active.view) === null) {
					return false;
				}
				if (!checking) {
					this.runWebSourceCommand(
						'itc-create-task-from-web-page',
						{
							app: this.app,
							leaf: active.leaf,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});
		this.addCommand({
			id: 'itc-insert-entry-template-from-web-page',
			name: t('command.insertEntryTemplateFromWebPage'),
			checkCallback: (checking) => {
				const active = getActiveWebViewer(this.app, [
					...this.popoutWorkspaces,
				]);
				if (!active || readWebPageUrl(active.view) === null) {
					return false;
				}
				if (!checking) {
					this.runWebSourceCommand(
						'itc-insert-entry-template-from-web-page',
						{
							app: this.app,
							leaf: active.leaf,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});
		this.addCommand({
			id: 'itc-create-task-from-web-selection',
			name: t('command.createTaskFromWebSelection'),
			checkCallback: (checking) => {
				const active = getActiveWebViewer(this.app, [
					...this.popoutWorkspaces,
				]);
				if (!active) {
					return false;
				}
				if (!checking) {
					this.runWebSourceCommand(
						'itc-create-task-from-web-selection',
						{
							app: this.app,
							leaf: active.leaf,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});
		this.addCommand({
			id: 'itc-insert-entry-template-from-web-selection',
			name: t('command.insertEntryTemplateFromWebSelection'),
			checkCallback: (checking) => {
				const active = getActiveWebViewer(this.app, [
					...this.popoutWorkspaces,
				]);
				if (!active) {
					return false;
				}
				if (!checking) {
					this.runWebSourceCommand(
						'itc-insert-entry-template-from-web-selection',
						{
							app: this.app,
							leaf: active.leaf,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});
		// PDF 选区 2 条命令（[[Plan-20261230-100637]] S2，口径改见 [[Plan-20261230-103932]] D2）：
		// 仅激活叶为 pdf 时出现；无选区由动作层给 Notice（不再隐藏命令）。
		this.addCommand({
			id: 'itc-create-task-from-pdf-selection',
			name: t('command.createTaskFromPdfSelection'),
			checkCallback: (checking) => {
				const active = getActivePdfView(this.app, [
					...this.popoutWorkspaces,
				]);
				if (!active) {
					return false;
				}
				if (!checking) {
					this.runPdfSourceCommand(
						'itc-create-task-from-pdf-selection',
						{
							app: this.app,
							leaf: active.leaf,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});
		this.addCommand({
			id: 'itc-insert-entry-template-from-pdf-selection',
			name: t('command.insertEntryTemplateFromPdfSelection'),
			checkCallback: (checking) => {
				const active = getActivePdfView(this.app, [
					...this.popoutWorkspaces,
				]);
				if (!active) {
					return false;
				}
				if (!checking) {
					this.runPdfSourceCommand(
						'itc-insert-entry-template-from-pdf-selection',
						{
							app: this.app,
							leaf: active.leaf,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});
		this.addCommand({
			id: 'itc-create-task-from-deliverable',
			name: t('command.createTaskFromDeliverable'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view || !view.canCreateTaskFromDeliverable()) {
					return false;
				}

				if (!checking) {
					void view.createTaskFromDeliverableFromSelection();
				}

				return true;
			},
		});
		// 把当前文件所有任务标记为完成（[[Plan-20261010-142226]] §二.5）。Task View 无核心
		// Editor → 不能用 editorCheckCallback，只能 checkCallback 双分派；两处都无 → 命令隐藏。
		this.addCommand({
			id: 'itc-mark-all-tasks-done',
			name: t('command.markAllTasksDone'),
			checkCallback: (checking) => {
				const md = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (md?.file && md.editor) {
					if (!checking) {
						markAllTasksDoneInMarkdown(md.editor);
					}
					return true;
				}
				const taskView =
					this.app.workspace.getActiveViewOfType(IOTOTaskView);
				if (taskView?.canMarkAllTasksDone()) {
					if (!checking) {
						void taskView.markAllTasksDone();
					}
					return true;
				}
				return false; // 两处都无 → 命令自动隐藏
			},
		});
		// Ctrl/Cmd+F 的移动端 / 命令面板入口（Q6：低频操作走命令面板，不占工具栏按钮位）。
		this.addCommand({
			id: 'itc-search-task-view',
			name: t('command.searchTaskView'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view) {
					return false;
				}

				if (!checking) {
					view.revealSearch();
				}

				return true;
			},
		});
		// 批量折叠 / 展开当前任务笔记的全部续写区（[[Plan-20261024-060243]]）。
		// 二态一条命令；无续写区时 `checkCallback` 返回 false → 命令从面板隐藏，
		// 不留下「点了没反应」的空转入口。
		this.addCommand({
			id: 'itc-toggle-all-continuation-folds',
			name: t('command.toggleAllContinuationFolds'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view?.canToggleAllContinuationFolds()) {
					return false;
				}
				if (!checking) {
					view.toggleAllContinuationFolds();
				}
				return true;
			},
		});
		// 批量折叠 / 展开当前任务笔记的全部子任务父卡（[[Plan-20261114-203739]] S6）。
		// 二态一条命令；没有「有子孙」的父任务时从面板隐藏。
		this.addCommand({
			id: 'itc-toggle-all-subtask-folds',
			name: t('command.toggleAllSubtaskFolds'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(IOTOTaskView);
				if (!view?.canToggleAllSubtaskFolds()) {
					return false;
				}
				if (!checking) {
					view.toggleAllSubtaskFolds();
				}
				return true;
			},
		});
		// 批量折叠 / 展开当前任务笔记的全部 Section（[[Plan-20261024-065930]]）。
		// 二态一条命令；无 Section 时 `checkCallback` 返回 false → 命令从面板隐藏。
		this.addCommand({
			id: 'itc-toggle-all-section-folds',
			name: t('command.toggleAllSectionFolds'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view?.canToggleAllSectionFolds()) {
					return false;
				}
				if (!checking) {
					void view.toggleAllSectionFolds();
				}
				return true;
			},
		});
		// 导出任务视图为图片（[[Plan-20261006-102142]] §2.4）。两条命令共用同一套门控与
		// 视图实现，区别只在最后「落盘附件」还是「写系统剪贴板」。
		this.addCommand({
			id: 'itc-export-task-view-image',
			name: t('command.exportTaskViewImage'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view) {
					return false;
				}

				if (!checking) {
					void view.exportAsImage();
				}

				return true;
			},
		});
		this.addCommand({
			id: 'itc-copy-task-view-image',
			name: t('command.copyTaskViewImage'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view) {
					return false;
				}

				if (!checking) {
					void view.copyImageToClipboard();
				}

				return true;
			},
		});
		// 键位帮助面板（[[Plan-20261028-110920]]）：低频 → 只留命令，不占工具栏按钮位；
		// 门控与 itc-add-task 同构：非本视图时为 false（避免「列的是别处才生效的键」）。
		this.addCommand({
			id: 'itc-show-task-view-shortcuts',
			name: t('command.showTaskViewShortcuts'),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(
					IOTOTaskView,
				);
				if (!view) {
					return false;
				}

				if (!checking) {
					openShortcutHelpModal(this.app, view);
				}

				return true;
			},
		});

		this.addCommand({
			id: 'open-tasks-center-view',
			name: t('command.openTasksCenterView'),
			callback: () => this.activateIOTOTasksCenterView(),
		});
		this.addCommand({
			id: 'open-project-center-view',
			name: t('command.openProjectCenterView'),
			callback: () => this.activateIOTOProjectCenterView(),
		});
		this.addCommand({
			id: 'open-priority-quadrant-view',
			name: t('command.openPriorityQuadrantView'),
			callback: () => this.activatePriorityQuadrantView(),
		});
		this.addCommand({
			id: 'open-period-trace-view',
			name: t('command.openPeriodTraceView'),
			callback: () => this.activatePeriodTraceView(),
		});

		this.addCommand({
			id: 'convert-selected-text-to-subtask',
			name: t('command.convertSelectedTextToSubtask'),
			editorCheckCallback: (checking, editor, ctx) => {
				const canExecute = canConvertSelectedTextToSubtask(
					ctx.file,
					editor.getSelection(),
					this.settings.tasksRootPath,
				);
				if (!canExecute) {
					return false;
				}

				if (!checking) {
					void convertSelectedTextToSubtask({
						app: this.app,
						editor,
						ctx,
						tasksRootPath: this.settings.tasksRootPath,
						templateConfig:
							this.settings.taskTemplateConfigs.normal,
						dateTaskDateFormat: this.settings.dateTaskDateFormat,
					}).catch((error: unknown) => {
						const message =
							error instanceof Error
								? error.message
								: t(
										'notice.convertSelectedTextToSubtaskFailed',
									);
						new Notice(message);
					});
				}

				return true;
			},
		});

		this.addCommand({
			id: 'batch-create-tasks-from-template',
			name: t('command.batchCreateTasksFromTemplate'),
			callback: () => {
				const existingLeaf = this.app.workspace.getLeavesOfType(
					IOTO_TASKS_CENTER_VIEW_TYPE,
				)[0];
				const existingView = existingLeaf?.view;
				if (existingView instanceof IOTOTasksCenterView) {
					void existingView.triggerBatchCreateFromTemplate();
					return;
				}

				void this.activateIOTOTasksCenterView().then(() => {
					const leaf = this.app.workspace.getLeavesOfType(
						IOTO_TASKS_CENTER_VIEW_TYPE,
					)[0];
					const view = leaf?.view;
					if (view instanceof IOTOTasksCenterView) {
						void view.triggerBatchCreateFromTemplate();
					}
				});
			},
		});

		this.addCommand({
			id: 'itc-toggle-batch-edit-mode',
			name: t('command.toggleBatchEditMode'),
			callback: () => {
				const view = this.getTasksCenterView();
				if (view) {
					view.toggleBatchEditMode();
					return;
				}
				void this.activateIOTOTasksCenterView().then(() => {
					this.getTasksCenterView()?.toggleBatchEditMode();
				});
			},
		});

		this.addCommand({
			id: 'itc-focus-task-search',
			name: t('command.focusTaskSearch'),
			callback: () => {
				const view = this.getTasksCenterView();
				if (view) {
					view.focusTaskSearch();
					return;
				}

				void this.activateIOTOTasksCenterView().then(() => {
					this.getTasksCenterView()?.focusTaskSearch();
				});
			},
		});

		this.addCommand({
			id: 'itc-clear-task-search',
			name: t('command.clearTaskSearch'),
			callback: () => {
				this.getTasksCenterView()?.clearTaskSearch();
			},
		});

		// 非任务笔记 ↔ 任务文件绑定（[[Plan-20261217-213823]] §4.4）：
		// 4 条命令与标签页图标菜单共用 `executeLinkedTaskCommand` 同一实现。
		this.addCommand({
			id: 'itc-bind-linked-task',
			name: t('command.bindLinkedTask'),
			checkCallback: (checking) => {
				const view =
					this.app.workspace.getActiveViewOfType(MarkdownView);
				const file = view?.file ?? null;
				if (!canBindLinkedTaskFile(file, this.settings.tasksRootPath)) {
					return false;
				}
				if (!checking) {
					this.runLinkedTaskCommand('itc-bind-linked-task', {
						app: this.app,
						sourceFile: file,
						selection: view?.editor.getSelection() ?? '',
						tasksRootPath: this.settings.tasksRootPath,
						entryTemplateConfig: this.settings.entryTemplateConfig,
					});
				}
				return true;
			},
		});

		this.addCommand({
			id: 'itc-unbind-linked-task',
			name: t('command.unbindLinkedTask'),
			checkCallback: (checking) => {
				const view =
					this.app.workspace.getActiveViewOfType(MarkdownView);
				const file = view?.file ?? null;
				if (
					!canUnbindLinkedTask(
						this.app,
						file,
						this.settings.tasksRootPath,
					)
				) {
					return false;
				}
				if (!checking) {
					this.runLinkedTaskCommand('itc-unbind-linked-task', {
						app: this.app,
						sourceFile: file,
						selection: view?.editor.getSelection() ?? '',
						tasksRootPath: this.settings.tasksRootPath,
						entryTemplateConfig: this.settings.entryTemplateConfig,
					});
				}
				return true;
			},
		});

		this.addCommand({
			id: 'itc-create-task-from-linked-selection',
			name: t('command.createTaskFromLinkedSelection'),
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (
					!canRunLinkedSelectionCommand(
						file,
						this.settings.tasksRootPath,
					) ||
					extractActiveSelection(editor).length === 0
				) {
					return false;
				}
				if (!checking) {
					this.runLinkedTaskCommand(
						'itc-create-task-from-linked-selection',
						{
							app: this.app,
							sourceFile: file,
							selection: editor.getSelection(),
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: 'itc-insert-entry-template-from-linked-selection',
			name: t('command.insertEntryTemplateFromLinkedSelection'),
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (
					!canRunLinkedSelectionCommand(
						file,
						this.settings.tasksRootPath,
					) ||
					extractActiveSelection(editor).length === 0
				) {
					return false;
				}
				if (!checking) {
					this.runLinkedTaskCommand(
						'itc-insert-entry-template-from-linked-selection',
						{
							app: this.app,
							sourceFile: file,
							selection: editor.getSelection(),
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});

		// 标题链接 / Block 链接创建任务与条目模板（[[Plan-20261218-102324]] §4.4）：
		// 4 条命令与编辑器右键菜单共用 `executeNoteLinkCommand` 同一实现。
		this.addCommand({
			id: 'itc-create-task-from-heading-link',
			name: t('command.createTaskFromHeadingLink'),
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (
					!canBindLinkedTaskFile(
						file,
						this.settings.tasksRootPath,
					) ||
					resolveCursorNoteLinkKind(this.app, file, editor) !==
						'heading'
				) {
					return false;
				}
				if (!checking) {
					this.runNoteLinkCommand('itc-create-task-from-heading-link', {
						app: this.app,
						sourceFile: file,
						editor,
						tasksRootPath: this.settings.tasksRootPath,
						entryTemplateConfig: this.settings.entryTemplateConfig,
					});
				}
				return true;
			},
		});

		this.addCommand({
			id: 'itc-insert-entry-template-from-heading-link',
			name: t('command.insertEntryTemplateFromHeadingLink'),
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (
					!canBindLinkedTaskFile(
						file,
						this.settings.tasksRootPath,
					) ||
					resolveCursorNoteLinkKind(this.app, file, editor) !==
						'heading'
				) {
					return false;
				}
				if (!checking) {
					this.runNoteLinkCommand(
						'itc-insert-entry-template-from-heading-link',
						{
							app: this.app,
							sourceFile: file,
							editor,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: 'itc-create-task-from-block-link',
			name: t('command.createTaskFromBlockLink'),
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (
					!canBindLinkedTaskFile(
						file,
						this.settings.tasksRootPath,
					) ||
					resolveCursorNoteLinkKind(this.app, file, editor) ===
						null
				) {
					return false;
				}
				if (!checking) {
					this.runNoteLinkCommand('itc-create-task-from-block-link', {
						app: this.app,
						sourceFile: file,
						editor,
						tasksRootPath: this.settings.tasksRootPath,
						entryTemplateConfig: this.settings.entryTemplateConfig,
					});
				}
				return true;
			},
		});

		this.addCommand({
			id: 'itc-insert-entry-template-from-block-link',
			name: t('command.insertEntryTemplateFromBlockLink'),
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (
					!canBindLinkedTaskFile(
						file,
						this.settings.tasksRootPath,
					) ||
					resolveCursorNoteLinkKind(this.app, file, editor) ===
						null
				) {
					return false;
				}
				if (!checking) {
					this.runNoteLinkCommand(
						'itc-insert-entry-template-from-block-link',
						{
							app: this.app,
							sourceFile: file,
							editor,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});

		// 文件链接 2 条命令（[[Plan-20261230-105346]]）：命令面板来源取当前活动文件
		// （任意 TFile，与文件浏览器 / 标题栏 `⋯` 同口径）；无活动文件时隐藏。
		// 执行复用 runFileLinkCommand，不改写盘内核，也不读写 ioto-linked-task 绑定。
		this.addCommand({
			id: 'itc-create-task-from-file-link',
			name: t('command.createTaskFromFileLink'),
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) {
					return false;
				}
				if (!checking) {
					this.runFileLinkCommand('itc-create-task-from-file-link', {
						app: this.app,
						sourceFile: file,
						tasksRootPath: this.settings.tasksRootPath,
						entryTemplateConfig:
							this.settings.entryTemplateConfig,
					});
				}
				return true;
			},
		});
		this.addCommand({
			id: 'itc-insert-entry-template-from-file-link',
			name: t('command.insertEntryTemplateFromFileLink'),
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) {
					return false;
				}
				if (!checking) {
					this.runFileLinkCommand(
						'itc-insert-entry-template-from-file-link',
						{
							app: this.app,
							sourceFile: file,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						},
					);
				}
				return true;
			},
		});

		this.addSettingTab(new IOTOTasksCenterSettingTab(this.app, this));
		// vault 刷新事件与悬浮按钮首扫延后到布局就绪：启动期任务文件的
		// create/modify 事件风暴不再进入 queueVaultRefresh，去抖全量刷新不再
		// 叠在启动窗口；回调早于各视图 onOpen，首轮扫描读到的仍是磁盘最新状态
		// （[[Plan-20261127-142715]] §P0-3，dashboard 同款）。
		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) {
				return;
			}
			// P0-1 接入位：回填必须早于任何 queueVaultRefresh（事件同在本回调注册）。
			void this.hydrateTaskFileCacheFromDisk();
			void this.hydrateNoteBodyCacheFromDisk();
			this.registerVaultRefreshEvents();
			this.scheduleViewToggleSync();
		});
		this.registerFoldStoreMaintenance();
		this.registerViewToggleEvents();
		this.registerTaskNoteMenuEvent();
		this.registerFileLinkMenuEvent();
		this.registerWebSourceMenuEvent();
		this.registerPdfSelectionCaptureEvents();
		// 非任务笔记 ↔ 任务文件绑定：自定义图标 + 标签页标题区图标管理器（[[Plan-20261217-213823]] §4.5）。
		registerLinkedTaskIcon();
		this.registerPopoutWorkspaceEvents();
		const linkedTaskIconManager = new LinkedTaskIconManager({
			app: this.app,
			getTasksRootPath: () => this.settings.tasksRootPath,
			openMenu: (menu, evt) => {
				menu.showAtMouseEvent(evt);
			},
			runCommand: (commandId, view, file) => {
				this.runLinkedTaskCommand(commandId, {
					app: this.app,
					sourceFile: file,
					selection: view.editor.getSelection(),
					tasksRootPath: this.settings.tasksRootPath,
					entryTemplateConfig: this.settings.entryTemplateConfig,
				});
			},
		});
		linkedTaskIconManager.registerEvents(this);
		this.linkedTaskIconManager = linkedTaskIconManager;
		// 编辑器右键菜单：有非空选区时追加选区两项（[[Plan-20261218-104521]]），
		// 无选区时按光标所在标题行 / Block 追加标题链接或区块链接两项
		// （[[Plan-20261218-102324]] §4.4）；移动端仅提供命令面板入口。
		this.registerEvent(
			this.app.workspace.on('editor-menu', (menu, editor, view) => {
				const file = view.file;
				if (!file) {
					return;
				}
				// 文件链接两项先追加：默认 "" section 内按添加顺序排列，天然位于下方
				// 选区 / 标题 / 区块三组之上（[[Plan-20261222-094639]] §3.3）。
				appendEditorFileLinkMenuItems(menu, {
					file,
					tasksRootPath: this.settings.tasksRootPath,
					onRun: (commandId) => {
						this.runFileLinkCommand(commandId, {
							app: this.app,
							sourceFile: file,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						});
					},
				});
				appendLinkedTaskEditorMenuItems(menu, {
					app: this.app,
					file,
					editor,
					tasksRootPath: this.settings.tasksRootPath,
					handlers: {
						onRunSelection: (commandId, selection) => {
							this.runLinkedTaskCommand(commandId, {
								app: this.app,
								sourceFile: file,
								selection,
								tasksRootPath: this.settings.tasksRootPath,
								entryTemplateConfig:
									this.settings.entryTemplateConfig,
							});
						},
						onRunNoteLink: (commandId) => {
							this.runNoteLinkCommand(commandId, {
								app: this.app,
								sourceFile: file,
								editor,
								tasksRootPath: this.settings.tasksRootPath,
								entryTemplateConfig:
									this.settings.entryTemplateConfig,
							});
						},
					},
				});
			}),
		);
		this.addCommand({
			id: 'itc-reload-custom-themes',
			name: t('command.reloadCustomThemes'),
			callback: async () => {
				const loader = this.customThemeLoader;
				if (!loader) return;
				try {
					await loader.rescan();
					new Notice(t('notice.customTheme.reloaded'));
				} catch (error) {
					new Notice(t('notice.customTheme.rescanFailed', [String(error)]));
				}
			},
		});
		this.addCommand({
			id: 'itc-copy-theme-agent-spec',
			name: t('command.copyThemeAgentSpec'),
			callback: async () => {
				const loader = this.customThemeLoader;
				const spec = loader
					? loader.getAgentSpec({ folderPath: loader.getFolderPath() })
					: '';
				try {
					await navigator.clipboard.writeText(spec);
					new Notice(t('notice.customTheme.specCopied'));
				} catch {
					new Notice(t('notice.customTheme.specCopyFailed'));
				}
			},
		});
		// 「条目控制」桥接：让 IOTOTask 卡片内联编辑态下的 Option+I 可用
		// （[[Plan-20261003-105625]]）；`register` 会在 onunload 时还原原方法。
		this.register(installItemControlBridge(this.app));
	}

	/** onLayoutReady 后首扫主题表并就绪，再复验当前选择（失效才回落并落盘）。 */
	private async initialThemeScan(): Promise<void> {
		if (this.unloaded || !this.customThemeLoader) return;
		await this.customThemeLoader.rescan();
		if (this.unloaded) return;
		this.themesReady = true;
		this.customThemeLoader.setReady(true);
		this.revalidateThemeSelection(customThemeRegistry.list(), {
			persistFallback: true,
		});
		this.applySettingsToOpenViews();
	}

	/** 主题表就绪后复验当前选择；失效 `custom:<id>` 回落 `glass` + Notice + 可选落盘。 */
	private revalidateThemeSelection(
		themes: readonly CustomThemeManifest[],
		options: { persistFallback: boolean },
	): void {
		if (!this.settings) return;
		const result = resolveThemeSelectionRevalidation(
			this.settings.appearanceStyle,
			themes,
		);
		const changed = result.appearanceStyle !== this.settings.appearanceStyle;
		this.settings.appearanceStyle = result.appearanceStyle;
		if (!result.fellBack) return;
		if (changed) {
			new Notice(t('notice.customTheme.invalidFallback'));
			if (options.persistFallback) void this.saveSettings();
		}
	}

	/** 主题文件增删改后：校验当前选中档，失效则回落 `glass` 并同步摘类。 */
	private handleCustomThemesChanged(): void {
		if (!this.settings || !this.themesReady) return;
		this.revalidateThemeSelection(customThemeRegistry.list(), {
			persistFallback: true,
		});
		this.applySettingsToOpenViews();
	}

	onunload(): void {
		// 「仅浏览后退出」也要落盘：flush 内含 unloaded 守卫，必须在置位之前调用。
		void this.flushNoteBodyCacheToDisk();
		this.unloaded = true;
		if (this.taskFileCacheFlushTimer !== null) {
			window.clearTimeout(this.taskFileCacheFlushTimer);
			this.taskFileCacheFlushTimer = null;
		}
		if (this.noteBodyCacheFlushTimer !== null) {
			window.clearTimeout(this.noteBodyCacheFlushTimer);
			this.noteBodyCacheFlushTimer = null;
		}
		restoreMacWindowButtons();
		// plugin:reload 等场景弹窗可能不随插件关闭：类留在 DOM 上会让 CSS
		// 以为按钮还藏着、标题却不缩进，压进按钮区。顺手摘干净。
		// （popout 窗口的弹窗在别的 document 上，藏按钮通路也只在主窗生效，
		// 这里按计划只扫主文档；v1 不跨窗口，[[Plan-20261102-184451]] §C4。）
		activeDocument
			.querySelectorAll(
				'.ioto-tasks-center__task-links-modal.is-frame-buttons-hidden',
			)
			.forEach((el) => el.removeClass('is-frame-buttons-hidden'));
	}

	async loadSettings() {
		const loadedData = (await this.loadData()) as
			| (Partial<IOTOTasksCenterSettings> & {
					taskTemplatePath?: string;
					resultRootPath?: string;
			  })
			| null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, loadedData ?? {});
		this.settings.tasksRootPath = normalizeConfiguredTasksRootPath(
			this.settings.tasksRootPath,
		);
		this.settings.inputRootPath = normalizeConfiguredInputRootPath(
			this.settings.inputRootPath,
		);
		this.settings.outputRootPath = normalizeConfiguredOutputRootPath(
			this.settings.outputRootPath,
		);
		if (
			loadedData &&
			!('outcomeRootPath' in loadedData) &&
			typeof loadedData.resultRootPath === 'string'
		) {
			this.settings.outcomeRootPath = loadedData.resultRootPath;
		}
		this.settings.outcomeRootPath = normalizeConfiguredOutcomeRootPath(
			this.settings.outcomeRootPath,
		);
		this.settings.taskTemplateConfigs = normalizeTaskTemplateConfigMap(
			loadedData?.taskTemplateConfigs,
			loadedData?.taskTemplatePath,
		);
		this.settings.taskListSortMode = normalizeTaskListSortMode(
			loadedData?.taskListSortMode,
		);
		this.settings.taskListCustomSortProperty =
			normalizeTaskListCustomSortProperty(
				loadedData?.taskListCustomSortProperty,
			);
		this.settings.taskListCustomSortDirection =
			normalizeTaskListCustomSortDirection(
				loadedData?.taskListCustomSortDirection,
			);
		this.settings.projectListSortMode = normalizeProjectListSortMode(
			loadedData?.projectListSortMode,
		);
		this.settings.projectListGroupMode = normalizeProjectListGroupMode(
			loadedData?.projectListGroupMode,
		);
		this.settings.enabledTaskCreationTypes =
			normalizeEnabledTaskCreationTypes(
				loadedData?.enabledTaskCreationTypes,
			);
		this.settings.taskLinkBadgeBackgroundMode =
			normalizeTaskLinkBadgeBackgroundMode(
				loadedData?.taskLinkBadgeBackgroundMode,
			);
		this.settings.dateTaskDateFormat = normalizeDateTaskDateFormat(
			this.settings.dateTaskDateFormat,
		);
		this.settings.projectCategoryOptions = normalizeProjectCategoryOptions(
			loadedData?.projectCategoryOptions,
		);
		this.settings.customTaskFilterTabs = normalizeCustomTaskFilterTabs(
			loadedData?.customTaskFilterTabs,
		);
		this.settings.hiddenTaskFilterTabs = normalizeHiddenTaskFilterTabs(
			loadedData?.hiddenTaskFilterTabs,
			this.settings.customTaskFilterTabs,
		);
		this.settings.batchTemplateConfig = normalizeBatchTemplateConfig(
			loadedData?.batchTemplateConfig,
		);
		this.settings.entryTemplateConfig = normalizeEntryTemplateConfig(
			loadedData?.entryTemplateConfig,
		);
		this.settings.taskSearchEntryMode = normalizeTaskSearchEntryMode(
			loadedData?.taskSearchEntryMode,
		);
		this.settings.taskFileLinkView = normalizeTaskFileLinkView(
			loadedData?.taskFileLinkView,
		);
		this.settings.customThemesFolder = normalizeCustomThemesFolder(
			this.settings.customThemesFolder,
		);
		// 启动期不碰主题字段：custom:<id> 原样保留，等 onLayoutReady 首扫后再复验。
		this.settings.appearanceStyle =
			normalizeTaskViewAppearanceStyleOnLoad(
				this.settings.appearanceStyle,
			);
		this.settings.tasksCenterAppearanceMode =
			normalizeTasksCenterAppearanceMode(
				loadedData?.tasksCenterAppearanceMode,
			);
		this.settings.recentTaskCount = normalizeRecentTaskCount(
			this.settings.recentTaskCount,
		);
		// 导出图片设置：非数 / 越界一律回落默认（对齐 normalizeRecentTaskCount 的做法）
		this.settings.exportImageWidthMode = normalizeExportImageWidthMode(
			this.settings.exportImageWidthMode,
		);
		this.settings.exportImageFixedWidth = normalizeExportImageFixedWidth(
			this.settings.exportImageFixedWidth,
		);
		this.settings.exportImageScale = normalizeExportImageScale(
			this.settings.exportImageScale,
		);
		this.settings.exportImageWithHeader =
			this.settings.exportImageWithHeader === true;
		this.settings.exportImageWithFooter =
			this.settings.exportImageWithFooter === true;
		// Task View 桌面端删除按钮：非 true 一律回落 false（默认关闭）
		this.settings.showTaskViewDeleteButtonOnDesktop =
			this.settings.showTaskViewDeleteButtonOnDesktop === true;
		// 快捷键帮助按钮：只有显式 false 才关闭（老 data.json 缺键 → 默认显示）
		this.settings.showTaskViewShortcutHelpButton =
			this.settings.showTaskViewShortcutHelpButton !== false;
		// 移动端 Section 图标：非 true 一律回落 false（默认极简，[[Plan-20261019-202817]] §3.3）
		this.settings.mobileSectionActionsVisible =
			this.settings.mobileSectionActionsVisible === true;
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	// --- 设置更新方法（薄封装转发到 settings-updaters，保持 public API 不变） ---

	async updateProjectListSortMode(
		sortMode: ProjectListSortMode,
	): Promise<void> {
		await updateProjectListSortMode(this, sortMode);
	}

	async updateProjectListGroupMode(
		groupMode: ProjectListGroupMode,
	): Promise<void> {
		await updateProjectListGroupMode(this, groupMode);
	}

	async updateTaskListSortMode(sortMode: TaskListSortMode): Promise<void> {
		await updateTaskListSortMode(this, sortMode);
	}

	async updateTaskListCustomSortProperty(property: string): Promise<void> {
		await updateTaskListCustomSortProperty(this, property);
	}

	async updateTaskListCustomSortDirection(
		direction: TaskListCustomSortDirection,
	): Promise<void> {
		await updateTaskListCustomSortDirection(this, direction);
	}

	async updateTaskListGroupMode(groupMode: TaskListGroupMode): Promise<void> {
		await updateTaskListGroupMode(this, groupMode);
	}

	async updateShowTaskHierarchy(show: boolean): Promise<void> {
		await updateShowTaskHierarchy(this, show);
	}

	async updateShowTaskPriority(show: boolean): Promise<void> {
		await updateShowTaskPriority(this, show);
	}

	async updateShowProjectNameInTaskList(show: boolean): Promise<void> {
		await updateShowProjectNameInTaskList(this, show);
	}

	async updateShowTaskNoteCoreMenu(show: boolean): Promise<void> {
		await updateShowTaskNoteCoreMenu(this, show);
	}

	async updateShowTaskNotePriorityMenu(show: boolean): Promise<void> {
		await updateShowTaskNotePriorityMenu(this, show);
	}

	async updateColorTaskTitleByPriority(color: boolean): Promise<void> {
		await updateColorTaskTitleByPriority(this, color);
	}

	async updateTaskListTimeFilter(filter: TaskListTimeFilter): Promise<void> {
		await updateTaskListTimeFilter(this, filter);
	}

	async updateShowTaskOutlinkCounts(show: boolean): Promise<void> {
		await updateShowTaskOutlinkCounts(this, show);
	}

	async updateTaskSearchEntryMode(mode: TaskSearchEntryMode): Promise<void> {
		await updateTaskSearchEntryMode(this, mode);
	}

	async updateAppearanceStyle(style: TaskViewAppearanceStyle): Promise<void> {
		await updateAppearanceStyle(this, style);
	}

	async updateTasksCenterAppearanceMode(
		mode: TasksCenterAppearanceMode,
	): Promise<void> {
		await updateTasksCenterAppearanceMode(this, mode);
	}

	async updateUseIOTOTaskViewAsDefault(value: boolean): Promise<void> {
		await updateUseIOTOTaskViewAsDefault(this, value);
	}

	async updateTaskFileLinkView(value: TaskFileLinkViewMode): Promise<void> {
		await updateTaskFileLinkView(this, value);
	}

	async updateRecentTaskCount(value: unknown): Promise<void> {
		await updateRecentTaskCount(this, value);
	}

	async updateShowTaskViewDeleteButtonOnDesktop(
		value: boolean,
	): Promise<void> {
		await updateShowTaskViewDeleteButtonOnDesktop(this, value);
	}

	async updateShowViewToggleButton(value: boolean): Promise<void> {
		await updateShowViewToggleButton(this, value);
		// rAF 在其它窗口（popout）获得焦点时会被暂停，开关必须当场生效，
		// 因此这里再同步扫一遍；关闭路径会连带清掉登记表里的 popout 按钮。
		syncFloatingToggles(this.getViewToggleHost());
	}

	async updateShowTaskViewShortcutHelpButton(value: boolean): Promise<void> {
		await updateShowTaskViewShortcutHelpButton(this, value);
		// 同 updateShowViewToggleButton：rAF 在未获焦窗口会被暂停，开关当场扫一遍。
		syncFloatingToggles(this.getViewToggleHost());
	}

	async updateMobileSectionActionsVisible(value: boolean): Promise<void> {
		await updateMobileSectionActionsVisible(this, value);
	}

	private async toggleMobileSectionActions(): Promise<void> {
		const next = !this.settings.mobileSectionActionsVisible;
		await this.updateMobileSectionActionsVisible(next);
		new Notice(
			t(
				next
					? 'view.notice.mobileSectionActionsShown'
					: 'view.notice.mobileSectionActionsHidden',
			),
		);
	}

	/**
	 * 组装 Task View 导出图片的运行时设置（供视图构造时注入的 provider 调用）。
	 * 惰性求值：每次导出都重取，改设置后**无需**即时刷视图（[[Plan-20261006-102142]] §2.5）。
	 */
	resolveExportOptions(): TaskViewExportOptions {
		return resolveExportOptions(this.settings);
	}

	async updateExportImageWidthMode(
		mode: TaskViewExportWidthMode,
	): Promise<void> {
		await updateExportImageWidthMode(this, mode);
	}

	async updateExportImageFixedWidth(value: unknown): Promise<void> {
		await updateExportImageFixedWidth(this, value);
	}

	async updateExportImageScale(value: unknown): Promise<void> {
		await updateExportImageScale(this, value);
	}

	async updateExportImageWithHeader(value: boolean): Promise<void> {
		await updateExportImageWithHeader(this, value);
	}

	async updateExportImageWithFooter(value: boolean): Promise<void> {
		await updateExportImageWithFooter(this, value);
	}

	async updateShowTaskSubtaskCount(show: boolean): Promise<void> {
		await updateShowTaskSubtaskCount(this, show);
	}

	async updateTaskLinkBadgeBackgroundMode(
		mode: TaskLinkBadgeBackgroundMode,
	): Promise<void> {
		await updateTaskLinkBadgeBackgroundMode(this, mode);
	}

	async updateShowTaskInputOutlinkCount(show: boolean): Promise<void> {
		await updateShowTaskInputOutlinkCount(this, show);
	}

	async updateShowTaskOutputOutlinkCount(show: boolean): Promise<void> {
		await updateShowTaskOutputOutlinkCount(this, show);
	}

	async updateShowTaskOutcomeOutlinkCount(show: boolean): Promise<void> {
		await updateShowTaskOutcomeOutlinkCount(this, show);
	}

	async updateTasksRootPath(path: string): Promise<void> {
		// 换根后旧 path 的解析缓存永不再命中，整体清掉。
		invalidateTaskFileFields();
		await updateTasksRootPath(this, path);
	}

	async updateInputRootPath(path: string): Promise<void> {
		await updateInputRootPath(this, path);
	}

	async updateOutputRootPath(path: string): Promise<void> {
		await updateOutputRootPath(this, path);
	}

	async updateOutcomeRootPath(path: string): Promise<void> {
		await updateOutcomeRootPath(this, path);
	}

	async updateCustomThemesFolder(
		value: unknown,
	): Promise<CustomThemeFolderUpdateResult> {
		return updateCustomThemesFolder(this, value);
	}

	async setProjectHidden(
		projectName: string,
		hidden: boolean,
	): Promise<void> {
		await setProjectHidden(this, projectName, hidden);
	}

	async updateHiddenTaskFilterTabs(ids: string[]): Promise<void> {
		await updateHiddenTaskFilterTabs(this, ids);
	}

	async updateCustomTaskFilterTabs(
		configs: CustomTaskFilterTabConfig[],
	): Promise<void> {
		await updateCustomTaskFilterTabs(this, configs);
	}

	async updateTaskTemplateConfig(
		type: TaskCreationType,
		config: Partial<TaskTemplateConfig>,
	): Promise<void> {
		await updateTaskTemplateConfig(this, type, config);
	}

	async updateDateTaskDateFormat(format: string): Promise<void> {
		await updateDateTaskDateFormat(this, format);
	}

	async updateEnabledTaskCreationTypes(
		types: TaskCreationType[],
	): Promise<void> {
		await updateEnabledTaskCreationTypes(this, types);
	}

	async addProjectCategoryOption(category: string): Promise<void> {
		await addProjectCategoryOption(this, category);
	}

	async renameProjectCategoryOption(
		oldName: string,
		newName: string,
	): Promise<void> {
		await renameProjectCategoryOption(this, oldName, newName);
	}

	async removeProjectCategoryOption(name: string): Promise<void> {
		await removeProjectCategoryOption(this, name);
	}

	async updateBatchTemplateConfig(
		config: BatchTemplateConfig,
	): Promise<void> {
		await updateBatchTemplateConfig(this, config);
	}

	async updateEntryTemplateConfig(
		config: EntryTemplateConfig,
	): Promise<void> {
		await updateEntryTemplateConfig(this, config);
	}

	// --- 视图激活（薄封装转发到 task-view-routing，保持 public API 不变） ---

	async activateIOTOTasksCenterView(): Promise<void> {
		await activateIOTOTasksCenterView(this.app);
	}

	async activateIOTOProjectCenterView(): Promise<void> {
		await activateIOTOProjectCenterView(this.app);
	}

	async activatePriorityQuadrantView(): Promise<void> {
		await activatePriorityQuadrantView(this.app);
	}

	async activatePeriodTraceView(): Promise<void> {
		await activatePeriodTraceView(this.app);
	}

	private getTasksCenterView(): IOTOTasksCenterView | null {
		return getTasksCenterView(this.app);
	}

	/**
	 * 任务视图的「查看相关链接」：任务中心开着就复用预览叶（与任务行右键 100% 一致），
	 * 没开就退到标签页（无锚点不该凭空分栏，同 `openTaskLinksFromSettings` 口径）。
	 * 走窄回调注入而非给视图塞 settings：视图不该知道 4 个根目录与排序口径。
	 */
	private openTaskLinksForPath(taskPath: string): void {
		const center = this.getTasksCenterView();
		if (center) {
			openTaskLinksFromView(center, taskPath);
			return;
		}
		openTaskLinksFromSettings(this.app, this.settings, taskPath);
	}

	// --- 生命周期：视图切换悬浮按钮（[[Plan-20261019-190001]]） ---

	/** 用工厂方法提供 host，避免字段初始化顺序问题。 */
	private getViewToggleHost(): FloatingToggleHost {
		return {
			app: this.app,
			getTasksRootPath: () => this.settings.tasksRootPath,
			isViewToggleVisible: () => this.settings.showViewToggleButton,
			isShortcutHelpEnabled: () =>
				this.settings.showTaskViewShortcutHelpButton,
			onToggle: (leaf) => {
				void toggleTaskViewForLeaf(
					this.app,
					this.settings.tasksRootPath,
					leaf,
				);
			},
		};
	}

	private scheduleViewToggleSync(): void {
		if (this.toggleSyncFrame !== null) {
			return;
		}
		this.toggleSyncFrame = window.requestAnimationFrame(() => {
			this.toggleSyncFrame = null;
			syncFloatingToggles(this.getViewToggleHost());
		});
	}

	private registerViewToggleEvents(): void {
		this.registerEvent(
			this.app.workspace.on('layout-change', () => {
				this.scheduleViewToggleSync();
			}),
		);
		this.registerEvent(
			this.app.workspace.on('file-open', () => {
				this.scheduleViewToggleSync();
			}),
		);
		this.registerEvent(
			this.app.vault.on('rename', () => {
				this.scheduleViewToggleSync();
			}),
		);
		// popout 的叶子不在 app.workspace.iterateAllLeaves 里，需按窗口补扫。
		this.registerEvent(
			this.app.workspace.on('window-open', (win) => {
				const workspace = (
					win as WorkspaceWindow & { workspace?: Workspace }
				).workspace;
				if (workspace) {
					syncFloatingToggles(this.getViewToggleHost(), workspace);
				}
			}),
		);
		this.register(() => {
			if (this.toggleSyncFrame !== null) {
				window.cancelAnimationFrame(this.toggleSyncFrame);
				this.toggleSyncFrame = null;
			}
		});
		this.register(() => removeFloatingToggles(this.app));
		// 加载期首扫已挪到 onLayoutReady 回调（[[Plan-20261127-142715]] §P0-3-4），
		// 避免与首屏装载争抢；事件监听本身保持原位。
	}

	/**
	 * 续写折叠态 / 搜索关键词 store 的两项生命周期维护（[[Plan-20261023-001403]] S4、
	 * [[Plan-20261112-153653]] Step 7）：笔记重命名跟着搬记录（否则状态「丢在旧路径」），
	 * 以及启动后清掉文件已不存在的死键。两类记录共用这一套维护。
	 *
	 * 清理放 `onLayoutReady`：别和首屏装载抢；`appId` 取不到就跳过（只是留死键，不影响状态）。
	 */
	private registerFoldStoreMaintenance(): void {
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				const storage = createFoldStorage(this.app);
				if (storage) {
					renameContinuationFolds(storage, oldPath, file.path);
					renameSearchRecord(storage, oldPath, file.path);
				}
			}),
		);
		this.app.workspace.onLayoutReady(() => {
			const storage = createFoldStorage(this.app);
			const appId = resolveAppId(this.app);
			if (!storage || !appId || typeof window === 'undefined') {
				return;
			}
			const storageKeys = Object.keys(window.localStorage);
			const fileExists = (path: string): boolean =>
				this.app.vault.getAbstractFileByPath(path) !== null;
			// 🔴 必须先按本库 appId 过滤：同机 localStorage 里同时存在多个库的记录，
			// 不筛会误删别的库（[[Plan-20261023-001403]] §0.1）。
			pruneContinuationFolds(storage, appId, storageKeys, fileExists);
			pruneSearchQueries(storage, appId, storageKeys, fileExists);
		});
	}

	// --- 生命周期：vault 事件注册与刷新 ---

	private registerVaultRefreshEvents(): void {
		this.registerEvent(
			this.app.vault.on('create', (file) => {
				this.queueVaultRefresh('create', file.path);
			}),
		);
		this.registerEvent(
			this.app.vault.on('delete', (file) => {
				this.queueVaultRefresh('delete', file.path);
			}),
		);
		this.registerEvent(
			this.app.vault.on('modify', (file) => {
				this.queueVaultRefresh('modify', file.path);
			}),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				this.queueVaultRefresh('rename', file.path, oldPath);
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on('resolve', () => {
				this.queuePeriodTraceRefresh();
			}),
		);
		this.register(() => {
			if (this.vaultRefreshTimer !== null) {
				window.clearTimeout(this.vaultRefreshTimer);
				this.vaultRefreshTimer = null;
			}
			if (this.periodTraceResolveTimer !== null) {
				window.clearTimeout(this.periodTraceResolveTimer);
				this.periodTraceResolveTimer = null;
			}
		});
	}

	private queuePeriodTraceRefresh(): void {
		if (this.periodTraceResolveTimer !== null) return;
		this.periodTraceResolveTimer = window.setTimeout(() => {
			this.periodTraceResolveTimer = null;
			void this.refreshPeriodTraceViews();
		}, 200);
	}

	// --- 生命周期：解析缓存跨会话持久化（[[Plan-20261127-142715]] §P0-1） ---

	/** 布局就绪后回填上次会话的解析缓存；失败静默降级冷扫描。 */
	private async hydrateTaskFileCacheFromDisk(): Promise<void> {
		const pluginDir = this.manifest.dir ?? `.obsidian/plugins/${this.manifest.id}`;
		const shardPath = getTaskFileCachePath(pluginDir);
		this.taskFileCacheShardPath = shardPath;
		const raw = await readCacheShard(this.app, shardPath);
		if (this.unloaded || raw === null) {
			return;
		}
		hydrateTaskFileCache(raw, this.settings.tasksRootPath);
		// 记录磁盘签名：回填即「内存 == 磁盘」，首轮刷新若无变动不重写。
		this.taskFileCacheDiskSignature = this.buildTaskFileCacheDiskSignature();
	}

	/** 刷新收尾后调度去抖落盘（2s）；脏位与磁盘签名双闸防抖动写盘。 */
	private scheduleTaskFileCacheFlush(): void {
		if (this.unloaded || this.taskFileCacheFlushTimer !== null) {
			return;
		}
		this.taskFileCacheFlushTimer = window.setTimeout(() => {
			this.taskFileCacheFlushTimer = null;
			void this.flushTaskFileCacheToDisk();
		}, 2000);
		this.register(() => {
			if (this.taskFileCacheFlushTimer !== null) {
				window.clearTimeout(this.taskFileCacheFlushTimer);
				this.taskFileCacheFlushTimer = null;
			}
		});
	}

	private async flushTaskFileCacheToDisk(): Promise<void> {
		if (this.unloaded || !isTaskFileCacheDirty()) {
			return;
		}
		const shardPath =
			this.taskFileCacheShardPath ??
			getTaskFileCachePath(
				this.manifest.dir ?? `.obsidian/plugins/${this.manifest.id}`,
			);
		this.taskFileCacheShardPath = shardPath;
		const tasksRootPath = this.settings.tasksRootPath;
		const payload = serializeTaskFileCache(tasksRootPath, (path) =>
			isPathInsideRoot(path, tasksRootPath),
		);
		const signature = this.buildTaskFileCacheDiskSignature();
		if (signature === this.taskFileCacheDiskSignature) {
			return;
		}
		if (await writeCacheShard(this.app, shardPath, payload)) {
			this.taskFileCacheDiskSignature = signature;
		}
	}

	/** 以「条目 [path,mtime,size] 的稳定拼接」为磁盘内容指纹，与 savedAt 无关。 */
	private buildTaskFileCacheDiskSignature(): string {
		const payload = serializeTaskFileCache(
			this.settings.tasksRootPath,
			() => true,
		);
		return payload.entries
			.map(([path, entry]) => `${path}:${entry.mtime}:${entry.size}`)
			.join('|');
	}

	// --- 生命周期：正文缓存跨会话持久化（[[Plan-20261220-094712]] M4） ---

	/** 布局就绪后回填上次会话的正文缓存；异常分片静默降级冷读。 */
	private async hydrateNoteBodyCacheFromDisk(): Promise<void> {
		const pluginDir = this.manifest.dir ?? `.obsidian/plugins/${this.manifest.id}`;
		const shardPath = getNoteBodyCachePath(pluginDir);
		this.noteBodyCacheShardPath = shardPath;
		const raw = await readCacheShard(this.app, shardPath);
		if (this.unloaded || raw === null) {
			return;
		}
		hydrateNoteBodyCache(raw);
		this.noteBodyCacheDiskSignature = this.buildNoteBodyCacheDiskSignature();
	}

	/** 刷新收尾后调度去抖落盘（2s）；脏位与磁盘签名双闸防抖动写盘。 */
	private scheduleNoteBodyCacheFlush(): void {
		if (this.unloaded || this.noteBodyCacheFlushTimer !== null) {
			return;
		}
		this.noteBodyCacheFlushTimer = window.setTimeout(() => {
			this.noteBodyCacheFlushTimer = null;
			void this.flushNoteBodyCacheToDisk();
		}, 2000);
		this.register(() => {
			if (this.noteBodyCacheFlushTimer !== null) {
				window.clearTimeout(this.noteBodyCacheFlushTimer);
				this.noteBodyCacheFlushTimer = null;
			}
		});
	}

	private async flushNoteBodyCacheToDisk(): Promise<void> {
		if (this.unloaded || !isNoteBodyCacheDirty()) {
			return;
		}
		const shardPath =
			this.noteBodyCacheShardPath ??
			getNoteBodyCachePath(
				this.manifest.dir ?? `.obsidian/plugins/${this.manifest.id}`,
			);
		this.noteBodyCacheShardPath = shardPath;
		const payload = serializeNoteBodyCache(
			(path) => this.app.vault.getAbstractFileByPath(path) instanceof TFile,
		);
		const signature = this.buildNoteBodyCacheDiskSignature();
		if (signature === this.noteBodyCacheDiskSignature) {
			return;
		}
		if (await writeCacheShard(this.app, shardPath, payload)) {
			this.noteBodyCacheDiskSignature = signature;
		}
	}

	/** 以「条目 [path,mtime,size] 的稳定拼接」为磁盘内容指纹，与 savedAt 无关。 */
	private buildNoteBodyCacheDiskSignature(): string {
		const payload = serializeNoteBodyCache();
		return payload.entries
			.map(([path, entry]) => `${path}:${entry.mtime}:${entry.size}`)
			.join('|');
	}

	/**
	 * 合并同一窗口内的多次 vault 变更。
	 *
	 * 批量建任务会连着发 N 个 create/modify，原来会触发 N 次整库重扫；
	 * 这里合并成一次，并且只针对改动涉及的项目更新角标。
	 */
	private queueVaultRefresh(
		kind: 'create' | 'delete' | 'modify' | 'rename',
		path: string,
		oldPath?: string,
	): void {
		if (!this.shouldRefreshTasksCenter(path, oldPath)) {
			return;
		}

		// 解析缓存按 (mtime, size) 自失效，这里只清理删除 / 重命名留下的死条目。
		invalidateTaskFileFields(path);
		if (oldPath) {
			invalidateTaskFileFields(oldPath);
		}

		const projectName = this.resolveProjectNameFromPath(path);
		const isProjectMetadata = path.endsWith(`/${PROJECT_METADATA_FILE_NAME}`);
		if (kind !== 'modify' || !projectName || isProjectMetadata) {
			// 结构变化、或分类元数据变化 → 项目表本身要重算，只能全量。
			this.pendingFullRefresh = true;
		} else {
			this.pendingProjectRefreshes.add(projectName);
		}

		if (this.vaultRefreshTimer !== null) {
			return;
		}

		this.vaultRefreshTimer = window.setTimeout(() => {
			this.vaultRefreshTimer = null;
			void this.flushVaultRefresh();
		}, VAULT_REFRESH_DEBOUNCE_MS);
	}

	private async flushVaultRefresh(): Promise<void> {
		const needsFullRefresh = this.pendingFullRefresh;
		const projectNames = [...this.pendingProjectRefreshes];
		this.pendingFullRefresh = false;
		this.pendingProjectRefreshes.clear();

		if (needsFullRefresh || projectNames.length === 0) {
			await this.refreshOpenViews();
			this.scheduleTaskFileCacheFlush();
			this.scheduleNoteBodyCacheFlush();
			return;
		}

		await this.refreshProjectCountsOnly(projectNames);
		// 象限与时段轨迹是跨项目聚合，单项目角标刷新替代不了，定向分支也要刷。
		await this.refreshPriorityQuadrantViews();
		await this.refreshPeriodTraceViews();
		this.scheduleTaskFileCacheFlush();
		this.scheduleNoteBodyCacheFlush();
	}

	/** 只更新项目角标：改动的不是当前项目时，任务列表无需跟着重载。 */
	private async refreshProjectCountsOnly(
		projectNames: string[],
	): Promise<void> {
		const targets = new Set(projectNames);
		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_TASKS_CENTER_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (!(view instanceof IOTOTasksCenterView)) {
				continue;
			}

			if (
				view.selectedProject !== null &&
				targets.has(view.selectedProject)
			) {
				await view.refreshFromVaultChange();
			} else {
				await view.refreshProjectIncompleteCounts(projectNames);
			}
		}

		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_PROJECT_CENTER_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOProjectCenterView) {
				await view.refreshFromVaultChange();
			}
		}
	}

	/** `3-任务/<项目>/...` → `<项目>`；不在任务根下或就是根本身时返回 null。 */
	private resolveProjectNameFromPath(path: string): string | null {
		const root = this.settings.tasksRootPath;
		if (!path.startsWith(`${root}/`)) {
			return null;
		}

		const rest = path.slice(root.length + 1);
		const separatorIndex = rest.indexOf('/');
		return separatorIndex > 0 ? rest.slice(0, separatorIndex) : null;
	}

	private registerPopoutWorkspaceEvents(): void {
		this.registerEvent(
			this.app.workspace.on('window-open', (win) => {
				const workspace = (
					win as WorkspaceWindow & { workspace?: Workspace }
				).workspace;
				if (workspace) {
					this.popoutWorkspaces.add(workspace);
				}
			}),
		);
		this.registerEvent(
			this.app.workspace.on('window-close', (win) => {
				const workspace = (
					win as WorkspaceWindow & { workspace?: Workspace }
				).workspace;
				if (workspace) {
					this.popoutWorkspaces.delete(workspace);
				}
			}),
		);
	}

	// 让用户在文件列表右键、标签页右键、笔记标题栏 ⋯ 菜单以及内部链接右键中，
	// 直接给任务笔记设置核心任务与优先级，无需回到任务中心。
	private runLinkedTaskCommand(
		commandId: LinkedTaskCommandId,
		context: LinkedTaskCommandContext,
	): void {
		void executeLinkedTaskCommand(commandId, {
			...context,
			extraWorkspaces: [...this.popoutWorkspaces],
		})
			.catch((error: unknown) => {
				const message =
					error instanceof Error ? error.message : String(error);
				new Notice(message);
			})
			.finally(() => {
				this.linkedTaskIconManager?.syncAll();
			});
	}

	private runNoteLinkCommand(
		commandId: NoteLinkCommandId,
		context: NoteLinkCommandContext,
	): void {
		void executeNoteLinkCommand(commandId, {
			...context,
			extraWorkspaces: [...this.popoutWorkspaces],
		})
			.catch((error: unknown) => {
				const message =
					error instanceof Error ? error.message : String(error);
				new Notice(message);
			})
			.finally(() => {
				this.linkedTaskIconManager?.syncAll();
			});
	}

	private runFileLinkCommand(
		commandId: FileLinkCommandId,
		context: FileLinkCommandContext,
	): void {
		void executeFileLinkCommand(commandId, {
			...context,
			extraWorkspaces: [...this.popoutWorkspaces],
		})
			.catch((error: unknown) => {
				const message =
					error instanceof Error ? error.message : String(error);
				new Notice(message);
			})
			.finally(() => {
				this.linkedTaskIconManager?.syncAll();
			});
	}

	// 文件浏览器右键 / 移动端长按单个文件，以及笔记视图标题栏 `⋯`（`more-options`）：
	// 基于文件链接创建任务或使用条目模板。仅放行 `file-explorer-context-menu` 与
	// `more-options` 来源；文件夹与多选右键不在本入口范围内。
	private runWebSourceCommand(
		commandId: WebSourceCommandId,
		context: Omit<WebSourceActionContext, 'extraWorkspaces'>,
	): void {
		void runWebSourceAction(commandId, {
			...context,
			extraWorkspaces: [...this.popoutWorkspaces],
		})
			.catch((error: unknown) => {
				const message =
					error instanceof Error ? error.message : String(error);
				new Notice(message);
			})
			.finally(() => {
				this.linkedTaskIconManager?.syncAll();
			});
	}

	private runPdfSourceCommand(
		commandId: PdfSourceCommandId,
		context: Omit<PdfSourceActionContext, 'extraWorkspaces'>,
	): void {
		void runPdfSourceAction(commandId, {
			...context,
			extraWorkspaces: [...this.popoutWorkspaces],
		})
			.catch((error: unknown) => {
				const message =
					error instanceof Error ? error.message : String(error);
				new Notice(message);
			})
			.finally(() => {
				this.linkedTaskIconManager?.syncAll();
			});
	}

	// 剪贴板两条命令（[[Plan-20270101-173457]] S2）：活动叶是可内联编辑的
	// IOTOTaskView 走视图链路（行为不变），其余情况走外部来源管道。
	private readWorkspaceActiveLeaf(
		workspace: Workspace | null | undefined,
	): WorkspaceLeaf | null {
		if (!workspace) {
			return null;
		}
		// activeLeaf 是核心事实行为，公开替代 API 不暴露「当前激活叶」。
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		return workspace.activeLeaf ?? null;
	}

	private findActiveTaskView(): IOTOTaskView | null {
		const mainView =
			this.app.workspace.getActiveViewOfType(IOTOTaskView);
		if (mainView) {
			return mainView;
		}
		for (const workspace of this.popoutWorkspaces) {
			const leaf = this.readWorkspaceActiveLeaf(workspace);
			if (leaf?.view instanceof IOTOTaskView) {
				return leaf.view;
			}
		}
		return null;
	}

	private resolveClipboardSourceLeaf(): WorkspaceLeaf | null {
		const mainLeaf = this.readWorkspaceActiveLeaf(this.app.workspace);
		if (mainLeaf) {
			return mainLeaf;
		}
		for (const workspace of this.popoutWorkspaces) {
			const leaf = this.readWorkspaceActiveLeaf(workspace);
			if (leaf) {
				return leaf;
			}
		}
		return null;
	}

	private runClipboardCommand(commandId: ClipboardSourceCommandId): void {
		const view = this.findActiveTaskView();
		if (view) {
			if (
				commandId === 'itc-create-task-from-clipboard' &&
				view.canAddTask()
			) {
				void view.createTaskFromClipboard();
				return;
			}
			if (
				commandId === 'itc-insert-entry-template-from-clipboard' &&
				view.canInsertEntryTemplate()
			) {
				void view.insertEntryTemplateFromClipboard();
				return;
			}
		}
		void runClipboardExternalAction(commandId, {
			app: this.app,
			tasksRootPath: this.settings.tasksRootPath,
			entryTemplateConfig: this.settings.entryTemplateConfig,
			extraWorkspaces: [...this.popoutWorkspaces],
			sourceLeaf: this.resolveClipboardSourceLeaf(),
			readClipboard: readClipboardText,
		})
			.catch((error: unknown) => {
				const message =
					error instanceof Error ? error.message : String(error);
				new Notice(message);
			})
			.finally(() => {
				this.linkedTaskIconManager?.syncAll();
			});
	}

	// Web viewer 标签页 `⋯` 菜单（[[Plan-20261230-093510]] S3）：`leaf-menu` 是核心事实
	// 行为事件（核心书签在用），未在 obsidian.d.ts 声明，用本地最小类型做鸭子类型监听。
	// 主工作区直接监听；popout workspace 在 window-open 时挂、window-close 时 offref。
	private registerWebSourceMenuEvent(): void {
		type LeafMenuWorkspaceLike = Workspace & {
			on(
				name: 'leaf-menu',
				callback: (menu: Menu, leaf: WorkspaceLeaf) => unknown,
				ctx?: unknown,
			): EventRef;
		};
		const handleLeafMenu = (menu: Menu, leaf: WorkspaceLeaf) => {
			const view = getWebViewerFromLeaf(leaf);
			if (view) {
				appendWebSourceMenuItems(menu, {
					onRun: (commandId) => {
						if (typeof menu.hide === 'function') {
							menu.hide();
						}
						this.runWebSourceCommand(commandId, {
							app: this.app,
							leaf,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						});
					},
				});
				return;
			}
			const pdfView = getPdfViewFromLeaf(leaf);
			if (!pdfView) {
				return;
			}
			appendPdfSelectionMenuItems(menu, {
				onRun: (commandId) => {
					if (typeof menu.hide === 'function') {
						menu.hide();
					}
					this.runPdfSourceCommand(commandId, {
						app: this.app,
						leaf,
						tasksRootPath: this.settings.tasksRootPath,
						entryTemplateConfig:
							this.settings.entryTemplateConfig,
					});
				},
			});
		};
		this.registerEvent(
			(
				this.app.workspace as unknown as LeafMenuWorkspaceLike
			).on('leaf-menu', handleLeafMenu),
		);
		this.registerEvent(
			this.app.workspace.on('window-open', (win) => {
				const workspace = (
					win as WorkspaceWindow & { workspace?: Workspace }
				).workspace;
				if (!workspace || this.popoutLeafMenuRefs.has(workspace)) {
					return;
				}
				const ref = (
					workspace as unknown as LeafMenuWorkspaceLike
				).on('leaf-menu', handleLeafMenu);
				this.popoutLeafMenuRefs.set(workspace, ref);
			}),
		);
		this.registerEvent(
			this.app.workspace.on('window-close', (win) => {
				const workspace = (
					win as WorkspaceWindow & { workspace?: Workspace }
				).workspace;
				if (!workspace) {
					return;
				}
				const ref = this.popoutLeafMenuRefs.get(workspace);
				if (!ref) {
					return;
				}
				workspace.offref(ref);
				this.popoutLeafMenuRefs.delete(workspace);
			}),
		);
		this.register(() => {
			for (const [workspace, ref] of this.popoutLeafMenuRefs) {
				workspace.offref(ref);
			}
			this.popoutLeafMenuRefs.clear();
		});
	}

	// PDF 选区快照文档监听（[[Plan-20261230-103932]] S2）：主窗口与每个 popout 的 document
	// 上挂 selectionchange（捕获）+ pointerdown（容器内清除）；按 document 去重并随卸载清理。
	private registerPdfSelectionCaptureEvents(): void {
		const attachDocument = (doc: Document | null | undefined) => {
			if (!doc || this.pdfSelectionDocCleanups.has(doc)) {
				return;
			}
			try {
				const onSelectionChange = () => {
					capturePdfSelectionSnapshots(this.app, [
						...this.popoutWorkspaces,
					]);
				};
				const onPointerDown = (evt: PointerEvent) => {
					clearPdfSelectionSnapshotAtTarget(
						this.app,
						[...this.popoutWorkspaces],
						evt.target,
					);
				};
				doc.addEventListener('selectionchange', onSelectionChange);
				doc.addEventListener('pointerdown', onPointerDown, {
					capture: true,
				});
				this.pdfSelectionDocCleanups.set(doc, () => {
					doc.removeEventListener(
						'selectionchange',
						onSelectionChange,
					);
					doc.removeEventListener(
						'pointerdown',
						onPointerDown,
						true,
					);
				});
			} catch {
				// 挂载失败不影响 PDF 阅读
			}
		};
		const detachDocument = (doc: Document | null | undefined) => {
			if (!doc) {
				return;
			}
			const cleanup = this.pdfSelectionDocCleanups.get(doc);
			if (!cleanup) {
				return;
			}
			try {
				cleanup();
			} catch {
				// 清理失败不抛错
			}
			this.pdfSelectionDocCleanups.delete(doc);
		};

		// 主窗口 document 固定为主窗口，不能随活动窗口切换
		attachDocument(window.document);
		this.registerEvent(
			this.app.workspace.on('window-open', (win) => {
				// popout 窗口自身 document（不随活动窗口切换）
				attachDocument((win as unknown as Window).document);
			}),
		);
		this.registerEvent(
			this.app.workspace.on('window-close', (win) => {
				// popout 窗口自身 document（不随活动窗口切换）
				detachDocument((win as unknown as Window).document);
			}),
		);
		this.register(() => {
			for (const cleanup of this.pdfSelectionDocCleanups.values()) {
				try {
					cleanup();
				} catch {
					// 清理失败不抛错
				}
			}
			this.pdfSelectionDocCleanups.clear();
		});
	}

	private registerFileLinkMenuEvent(): void {
		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file, source) => {
				const sourceFile = resolveFileLinkMenuFile(file, source);
				if (!sourceFile) {
					return;
				}
				appendFileLinkMenuItems(menu, {
					onRun: (commandId) => {
						if (typeof menu.hide === 'function') {
							menu.hide();
						}
						this.runFileLinkCommand(commandId, {
							app: this.app,
							sourceFile,
							tasksRootPath: this.settings.tasksRootPath,
							entryTemplateConfig:
								this.settings.entryTemplateConfig,
						});
					},
				});
			}),
		);
	}

	private registerTaskNoteMenuEvent(): void {
		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file, _source, leaf) => {
				if (!isTaskNoteFile(file, this.settings.tasksRootPath)) {
					return;
				}

				// 「以 IOTO 任务视图打开 / 切回 Markdown」是移动端唯一的互切入口
				// （本插件 isDesktopOnly: false，移动端没有 contextmenu）。
				appendTaskViewMenuItems(
					this.app,
					this.settings.tasksRootPath,
					menu,
					file,
					leaf,
				);

				// 跨项目移动是低频笔记级动作：独立菜单项放在两个菜单开关的提前 return
				// 之前，保证「任务笔记右键设置项」在文件列表 / 标签页 ⋯ / 内部链接右键里
				// 恒可用（[[Plan-20261205-113955]] §P2 ③）。
				if (file.name !== PROJECT_METADATA_FILE_NAME) {
					menu.addItem((item) =>
						item
							.setTitle(
								t('view.iotoTaskView.noteMenu.moveToProject'),
							)
							.setIcon('folder-input')
							.onClick(() => {
								if (typeof menu.hide === 'function') {
									menu.hide();
								}
								window.setTimeout(() => {
									void moveTaskNoteToProject(
										this.app,
										this.settings.tasksRootPath,
										file,
										this.settings.hiddenProjectNames,
										this.settings.outcomeRootPath,
									);
								}, 50);
							}),
					);
				}

				if (
					!this.settings.showTaskNoteCoreMenu &&
					!this.settings.showTaskNotePriorityMenu
				) {
					return;
				}

				const frontmatter =
					this.app.metadataCache.getFileCache(file)?.frontmatter;
				buildTaskNoteMenu({
					app: this.app,
					file,
					menu,
					settings: {
						showCore: this.settings.showTaskNoteCoreMenu,
						showPriority: this.settings.showTaskNotePriorityMenu,
					},
					starred: resolveStarredFromSources({
						metadataValue: frontmatter?.['Starred'],
					}),
					priority: resolvePriorityFromSources({
						metadataValue: frontmatter?.['Priority'],
					}),
				});
			}),
		);
	}


	/**
	 * 将当前设置应用到所有已打开的视图。public 以便 settings-updaters 的
	 * SettingsUpdaterHost 接口结构化满足（更新函数在 saveSettings 后调用此方法刷视图）。
	 */
	applySettingsToOpenViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_TASKS_CENTER_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOTasksCenterView) {
				void view.handleSettingsChange();
			}
		}

		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_PROJECT_CENTER_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOProjectCenterView) {
				void view.handleSettingsChange();
			}
		}

		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_TASK_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOTaskView) {
				view.applyAppearanceStyle();
				view.applyMobileSectionActions();
				view.applyRecentTaskCount();
				view.applyEntryTemplate();
				view.applyDeleteButtonSetting();
			}
		}

		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_PRIORITY_QUADRANT_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOPriorityQuadrantView) {
				void view.handleSettingsChange();
			}
		}

		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_PERIOD_TRACE_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOPeriodTraceView) {
				void view.handleSettingsChange();
			}
		}

		// 设置开关即时生效：改根目录 / 关开关都靠这一行刷悬浮按钮（§3.9）。
		this.scheduleViewToggleSync();
	}

	private async refreshOpenViews(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_TASKS_CENTER_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOTasksCenterView) {
				await view.refreshFromVaultChange();
			}
		}

		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_PROJECT_CENTER_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOProjectCenterView) {
				await view.refreshFromVaultChange();
			}
		}

		await this.refreshPriorityQuadrantViews();
		await this.refreshPeriodTraceViews();
		this.scheduleTaskFileCacheFlush();
	}

	private async refreshPriorityQuadrantViews(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_PRIORITY_QUADRANT_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOPriorityQuadrantView) {
				await view.refreshFromVaultChange();
			}
		}
	}

	private async refreshPeriodTraceViews(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(
			IOTO_PERIOD_TRACE_VIEW_TYPE,
		)) {
			const view = leaf.view;
			if (view instanceof IOTOPeriodTraceView) {
				await view.refreshFromVaultChange();
			}
		}
	}

	private shouldRefreshTasksCenter(path: string, oldPath?: string): boolean {
		const roots = [
			this.settings.tasksRootPath,
			this.settings.inputRootPath,
			this.settings.outputRootPath,
			this.settings.outcomeRootPath,
		];
		return [path, oldPath]
			.filter((value): value is string => Boolean(value))
			.some((candidate) =>
				roots.some(
					(root) =>
						candidate === root || candidate.startsWith(`${root}/`),
				),
			);
	}
}
