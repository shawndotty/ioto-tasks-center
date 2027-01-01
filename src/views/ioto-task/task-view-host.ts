/**
 * `IOTOTaskView` → `./ioto-task/*` 子模块的**显式状态契约**。
 *
 * 目的（[[Plan-20261009-155708]] / [[Discuss-20261009-154708]] §五.B）：把 barrel 里
 * 「事实上公共」的状态面变成受编译器约束的契约，并允许子模块用 stub 单测。
 *
 * ⚠️ 禁止 import `IOTOTaskView`（会重新引入类型环）；只允许 obsidian 类型与叶子类型。
 * 范式同源：`ProjectCenterViewContext` / `SettingsUpdaterHost` / `ItemControlBridgeHost`。
 *
 * 读字段标 `readonly`（子模块不得写）；确实被子模块写的状态保持可变声明。
 * `IOTOTaskView` 结构性满足该接口，barrel 侧传 `this` 即可，无需 `implements`。
 */

import type { App, Component, HoverPopover, TFile, WorkspaceLeaf } from 'obsidian';
import type { EditorView } from '@codemirror/view';

import type {
	TaskFileLinkViewMode,
	TaskViewAppearanceStyle,
	TaskViewExportOptions,
} from '../../settings';
import type { EntryTemplateKeySpec } from '../../tasks-center/task-entry-template-command';
import type { EntryTemplateConfig } from '../../tasks-center/task-entry-template';
import type { CommitOutcome, TaskLineTransform } from './commit-task-line';
import type { AutosaveScheduler } from './edit-autosave';
import type { EmbeddedEditorHandle } from './embedded-editor';
import type { SectionTitleEditorHandle } from './task-view-section-title-edit';
import type { ExternalSectionZoomPreserveTarget } from './task-view-section-zoom';
import type { ExternalTaskSelectionTarget } from './task-view-external-selection';
import type { EditingKind } from './task-view-editing-state';
import type {
	EditCaretPoint,
	TaskContinuationFold,
	TaskHierarchyFold,
	TaskNoteEditing,
	TaskNoteFilters,
} from './render-note-types';
import type { ToolbarButtonClickContext } from './task-view-constants';

export interface TaskViewHost extends Component {
	// ---- 继承自 TextFileView / FileView / ItemView（子模块直用）----
	readonly app: App;
	readonly file: TFile | null;
	readonly contentEl: HTMLElement;
	/**
	 * 本视图所在的叶子。子模块里「就地换文件」必须用它，
	 * 不能用 `workspace.getLeaf(false)`（后者跳过 pin 住的叶子，落点会跑偏）。
	 */
	readonly leaf: WorkspaceLeaf;
	/** 子模块读写（写盘后同步），保持可变。 */
	data: string;
	getDisplayText(): string;

	// ---- 只读 provider / 稳定引用（与 barrel 既有 readonly 口径一致）----
	readonly supportsInlineEdit: () => boolean;
	readonly appearanceStyleProvider: () => TaskViewAppearanceStyle;
	/**
	 * 落盘 + 广播外观设置（= `plugin.updateAppearanceStyle`）；
	 * **≠ `applyAppearanceStyle`**（那个只切 `contentEl` 的类）。
	 * 子模块只拿到「设置一档」这一个窄口，不接触整个 settings
	 * （[[Plan-20261104-130657]] §三.C2）。
	 */
	readonly setAppearanceStyleSetting: (
		style: TaskViewAppearanceStyle,
	) => void;
	readonly recentTaskCountProvider: () => number;
	readonly exportOptionsProvider: () => TaskViewExportOptions;
	readonly entryTemplateProvider: () => EntryTemplateConfig;
	/**
	 * 条目模板编辑用：当前 tasks 根目录（设置页同款项目候选口径）。
	 * 窄回调，不让视图 import plugin 类（[[Plan-20261204-063321]] §2.5）。
	 */
	readonly tasksRootPathProvider: () => string;
	/** 落库 + 规范化 + 广播到已开视图（= `plugin.updateEntryTemplateConfig`）。 */
	readonly updateEntryTemplateConfig: (
		config: EntryTemplateConfig,
	) => Promise<void>;
	readonly deleteButtonOnDesktopProvider: () => boolean;
	/** 手机端是否显示 Section 标题栏图标（[[Plan-20261019-202817]] §3.5）。 */
	readonly mobileSectionActionsVisibleProvider: () => boolean;
	/**
	 * 任务视图内链接打开方式 + 任务根目录（一次装两个值，避免给构造函数再加两个
	 * 参数；[[Plan-20261025-103944]] §3.4）。点击瞬间现读，改设置无需重绘。
	 */
	readonly taskFileLinkPolicyProvider: () => {
		mode: TaskFileLinkViewMode;
		tasksRootPath: string;
	};
	/**
	 * 查看任务笔记的相关链接（[[Plan-20261103-103716]] §四.C6）：任务中心开着 →
	 * 复用预览叶；没开 → 标签页。视图不该知道 4 个根目录与排序口径，只收一个回调。
	 */
	readonly openTaskLinks: (taskPath: string) => void;
	readonly autosave: AutosaveScheduler;
	readonly hoverPreviewParent: { hoverPopover: HoverPopover | null };

	// ---- 可变状态：数据 / 渲染 ----
	collapsedSections: Set<string>;
	/**
	 * 续写区折叠态（键 = 续写正文哈希，见 `continuation-fold.ts`）。
	 * **内存真源**；每次装载由 `hydrateContinuationFolds` 按笔记路径从 store 灌回
	 * （`task-view-fold-store.ts`），`clear()` 只负责把叶子态归零。
	 */
	continuationCollapsed: Set<string>;
	/**
	 * 子任务层级折叠态（键 = `h:<indent>:<hash>:<ordinal>`，见 `task-hierarchy-fold.ts`）。
	 * **内存真源**；每次装载由 `hydrateSubtaskFolds` 按笔记路径从 store 灌回。
	 */
	subtasksCollapsed: Set<string>;
	/**
	 * `setState` 暂存的叶子级折叠键（一次性迁移），由两个 hydrate 认领后清空。
	 * `path` = `state.file`，与当前文件不符时丢弃（防叶子复用串态）。
	 * `continuations` / `sections` 分别由 `hydrateContinuationFolds` /
	 * `hydrateSectionFolds` 认领（[[Plan-20261023-062616]] S5）。
	 */
	pendingLeafFolds: {
		path: string;
		continuations: string[];
		sections: string[];
	} | null;
	lastLoadedText: string;
	isRendering: boolean;
	isExporting: boolean;
	/**
	 * 就地取消进行中的拖拽手势（ghost / 落点线 / 类名 / 指针捕获）。
	 * 整树重建前必须调用，否则捕获随旧 DOM 消失、state 卡在 dragging=true
	 * （[[Research-20261017-112730]] §四）。由两个手势模块在 beginDrag 时登记。
	 */
	cancelActiveDrag?: () => void;
	listTransitionToken: number;
	listTransitionCleanup: (() => void) | null;
	commandReadinessTimer: number | null;

	// ---- 可变状态：选择态 ----
	selectedLine: number | null;
	/**
	 * 多选附加成员（文件行号，**不含锚点**）。空集 = 纯单选，行为与之前逐字节一致。
	 * 与 `selectedLine` 同口径：**不持久化**（不进 `getState`），`clear()` 归零。
	 * 唯一写点是 `task-view-multi-selection.ts`（[[Plan-20261101-054951]] §四.1）。
	 */
	multiLines: Set<number>;
	/** 🔴 集合的归属锚点：`multiAnchor !== selectedLine` ⇒ 集合作废（自动收窄为单选）。 */
	multiAnchor: number | null;
	pendingDeleteLine: number | null;
	pendingDeleteEl: HTMLElement | null;

	// ---- 可变状态：标题内联编辑 ----
	editingLine: number | null;
	editingOriginalLine: string;
	editingHandle: EmbeddedEditorHandle | null;
	pendingCommit: Promise<void> | null;
	autosaveRunning: boolean;
	/**
	 * Section 编辑态的 `startLine`（= 被编辑 Section 的 `startLine`）；非编辑态 `null`。
	 * `resolveEditingKind` 见到即返回 `'section'`。
	 */
	sectionEditLine: number | null;
	/** Section 编辑块首行（快照，0 基，含）。 */
	sectionEditStartLine: number;
	/** Section 编辑块末行（快照，0 基，含）。 */
	sectionEditEndLine: number;
	/** Section 编辑块各行原文（快照，行漂移后二次定位用）。 */
	sectionEditOriginalLines: string[];
	/** Section 编辑器句柄（`null` = 未挂载）。 */
	sectionEditHandle: EmbeddedEditorHandle | null;
	/** Section 编辑器宿主 div（`destroy()` 只 empty 不 remove，需显式回收）。 */
	sectionEditHostEl: HTMLElement | null;

	// ---- 可变状态：Section 标题就地编辑（[[Plan-20261019-122509]] §2.4）----
	/** 被改名 Section 的 `startLine`；非编辑态 `null`。`resolveEditingKind` 见到即 `'section-title'`。 */
	sectionTitleEditLine: number | null;
	/** 标题行原文快照（提交时做行漂移复核）。 */
	sectionTitleEditOriginalLine: string;
	/** 标题输入框句柄（`null` = 未挂载）。 */
	sectionTitleEditHandle: SectionTitleEditorHandle | null;
	/** 带 `.is-title-editing` 的 `<section>`（提交收尾 / 失败兜底用）。 */
	sectionTitleEditSectionEl: HTMLElement | null;

	/** 派生真源（只读）：由四个行号推导，禁止直接写（`task-view-editing-state.ts`）。 */
	readonly editingKind: EditingKind;

	// ---- 可变状态：聚焦放大 ----
	zoomLine: number | null;

	// ---- 可变状态：润色进行中（[[Plan-20261125-212649]] §5.5）----
	/**
	 * 润色进行中状态：行号 → 正文指纹（`null` = flush 前，仅按行命中）。
	 * **瞬态**，不进 `getState`；`clear()` / `onunload()` 归零。
	 * 读写一律走 `task-polish-status.ts` 的方法，不直接改 Map 引用。
	 */
	polishPending: Map<number, string | null>;

	// ---- 可变状态：只看本节（Section 级布局聚焦）----
	/** 被聚焦 Section 的 `startLine`；`null` = 未聚焦。瞬态，不进 `getState`。 */
	sectionZoomLine: number | null;
	/**
	 * 主任务区命中的顶层 Section 起始行；未标记 / 属性失效 → `null`。
	 * 由 `reloadFilters()` 在每次重绘时从 `data` 重算（外部改属性自动生效）。
	 */
	primarySectionLine: number | null;
	/** 进入聚焦前的滚动位置（退出恢复）。 */
	sectionZoomScrollTop: number | null;
	/** 进入聚焦前选中的行（退出时若仍存在且未被改选则回填）。 */
	sectionZoomPrevSelectedLine: number | null;
	/**
	 * 外部写盘保留「只看本节」的一次性标记（[[Research-20270101-222155]] 方案 A）；
	 * `null` = 无标记。瞬态，不进 `getState`。
	 */
	pendingExternalSectionZoomPreserve: ExternalSectionZoomPreserveTarget | null;
	/**
	 * 外部写盘后选中新任务的一次性标记（[[Research-20270101-224118]] 方案 A）；
	 * `null` = 无标记。瞬态，不进 `getState`。
	 */
	pendingExternalTaskSelection: ExternalTaskSelectionTarget | null;

	// ---- 可变状态：续行编辑 ----
	continuationLine: number | null;
	continuationStartLine: number;
	continuationEndLine: number;
	continuationOriginalLines: string[];
	continuationHandle: EmbeddedEditorHandle | null;
	continuationHostEl: HTMLElement | null;
	continuationIsNew: boolean;
	continuationDraftContainerEl: HTMLElement | null;

	// ---- 可变状态：外部写回窗口 ----
	externalWritebackActive: boolean;
	externalWritebackBlurred: boolean;
	externalWritebackDirty: boolean;

	// ---- 可变状态：搜索 / 过滤 ----
	searchQuery: string;
	searchDebounce: number | null;
	filters: TaskNoteFilters;

	// ---- 可变状态：工具栏 / 搜索条 DOM 句柄 ----
	toolbarEl: HTMLElement | null;
	bodyEl: HTMLElement | null;
	toggleTaskBlocksEl: HTMLButtonElement | null;
	togglePendingEl: HTMLButtonElement | null;
	toggleRecentEl: HTMLButtonElement | null;
	searchToggleEl: HTMLButtonElement | null;
	runTaskEl: HTMLButtonElement | null;
	addTaskEl: HTMLButtonElement | null;
	deleteTaskEl: HTMLButtonElement | null;
	searchBarEl: HTMLElement | null;
	searchInputEl: HTMLInputElement | null;
	searchPrevEl: HTMLButtonElement | null;
	searchNextEl: HTMLButtonElement | null;

	// ---- 薄代理方法：顶部控制栏 ----
	buildToolbar(): void;
	refreshToolbarState(): void;
	refreshDeleteButtonVisibility(): void;

	// ---- 薄代理方法：关键词搜索条 ----
	revealSearch(): void;
	toggleSearch(): void;
	refreshSearchToggleState(): void;
	onSearchInput(): void;
	closeSearch(): void;
	stepMatch(delta: 1 | -1): void;
	refreshSearchNavState(): void;

	// ---- 薄代理方法：过滤开关 ----
	reloadFilters(): void;
	toggleFilter(kind: keyof TaskNoteFilters): Promise<void>;

	// ---- 薄代理方法：渲染主入口 ----
	renderNote(
		data: string,
		options?: {
			skipAnchorRestore?: boolean;
			animateRecentSwap?: boolean;
			resetScroll?: boolean;
		},
	): void;
	scheduleListPlay(callback: () => void): void;
	cancelListTransition(): void;
	prefersReducedMotion(): boolean;
	syncSelectionClass(): void;
	reloadFromVault(): Promise<void>;
	buildEditingController(): TaskNoteEditing;
	/** 续写区折叠控制器（薄代理；缺省不作为 = 全展开且不渲染箭头）。 */
	getContinuationFold(): TaskContinuationFold;
	/** 子任务层级折叠控制器（薄代理；缺省不作为 = 不出箭头、不折叠）。 */
	getSubtaskFold(): TaskHierarchyFold;
	/** 取走 `setState` 暂存的叶子级折叠键（一次性迁移用）。 */
	takePendingLeafFolds(): {
		path: string;
		continuations: string[];
		sections: string[];
	} | null;

	// ---- 薄代理方法：聚焦放大 ----
	toggleZoomCard(line: number): void;
	enterZoom(line: number, point?: EditCaretPoint | null): Promise<void>;
	exitZoom(): void;
	restoreZoom(): void;
	flushZoomEdit(): Promise<void>;
	focusZoomEditor(line: number, point?: EditCaretPoint | null): void;

	// ---- 薄代理方法：只看本节 ----
	toggleSectionZoom(startLine: number): void;
	enterSectionZoom(startLine: number): void;
	exitSectionZoom(): void;
	restoreSectionZoom(): void;
	setExternalSectionZoomPreserve(
		target: ExternalSectionZoomPreserveTarget | null,
	): void;
	/** 外部写盘后选中新任务的一次性标记（[[Research-20270101-224118]] 方案 A）。 */
	setExternalTaskSelection(target: ExternalTaskSelectionTarget | null): void;

	/** 只读态（切 Markdown / 关内联编辑）：无 flag 按钮、命令不可用。 */
	canTogglePrimarySection(): boolean;
	/** 切换指定 Section 的主任务区标记（[[Plan-20261024-072014]] §4.4）。 */
	togglePrimarySection(startLine: number): Promise<void>;
	/** 按「当前上下文」推导 Section 再切换（命令面板入口）。 */
	toggleCurrentPrimarySection(): Promise<void>;

	// ---- 薄代理方法：批量折叠（命令面板与笔记右键菜单同一门禁）----
	/**
	 * 当前笔记是否有可折叠 Section / 续写区（纯 `data` 解析，不扫 DOM）。
	 * 两个菜单入口与命令面板共用它，保证「面板里没有的项，菜单里也不出现」。
	 */
	canToggleAllSectionFolds(): boolean;
	canToggleAllContinuationFolds(): boolean;
	canToggleAllSubtaskFolds(): boolean;
	/** 二态切换全文件全部 Section（async：flush + 退聚焦 + 落盘 + 重绘）。 */
	toggleAllSectionFolds(): Promise<boolean>;
	/** 二态切换全文件全部续写区（同步：不重绘，只改集合与已渲染节点）。 */
	toggleAllContinuationFolds(): boolean;
	/** 二态切换全文件全部子任务父卡（同步：不重绘，只改集合与已渲染节点）。 */
	toggleAllSubtaskFolds(): boolean;

	// ---- 薄代理方法：命令就绪补偿 ----
	canDispatch(commandId: string): boolean;
	dispatchCommand(commandId: string): void;
	awaitCommandReadiness(): void;

	// ---- 薄代理方法：选择态 ----
	select(line: number): void;
	applySelection(line: number): void;
	restoreSelectionFocusAfterBlurCommit(line: number): void;
	deleteSelected(line: number): Promise<void>;
	indentSelected(line: number, delta: number): Promise<void>;
	requestDelete(line: number): Promise<void>;
	cancelPendingDelete(refocus?: boolean): void;
	confirmPendingDelete(): void;
	insertSibling(line: number): Promise<void>;
	scrollCardIntoView(cardEl: HTMLElement): void;
	beginContinuationOrNew(line: number): Promise<void>;
	/** 同级任务互换（[[Plan-20261014-194115]] §4.4）：与上 / 下一个同级兄弟整块对调。 */
	canSwapSelectedTask(direction: 'prev' | 'next'): boolean;
	swapSelectedTask(direction: 'prev' | 'next'): Promise<void>;
	/** 条目 pin 切换（[[Plan-20261022-200135]] S4）：给选中卡加 / 去 `#ioto/pin`。 */
	canToggleSelectedTaskPin(): boolean;
	toggleSelectedTaskPin(): Promise<void>;
	/**
	 * 条目 pin / repeat 切换（右键菜单，**显式行号**，不依赖 selectedLine；
	 * [[Plan-20261023-104335]] §4.4）。
	 */
	toggleTaskPin(line: number): Promise<void>;
	toggleTaskRepeat(line: number): Promise<void>;
	/** 右键菜单批量 pin / repeat（[[Plan-20261104-060428]] C11）：统一到给定目标态。 */
	setTasksPin(lines: readonly number[], pinned: boolean): Promise<void>;
	setTasksRepeat(lines: readonly number[], repeated: boolean): Promise<void>;
	/** 右键菜单批量「标记为完成」（[[Plan-20261104-063936]]）：单向、不级联，一次原子写。 */
	markTasksDone(lines: readonly number[]): Promise<void>;
	/** 创建任务副本（[[Plan-20261023-145916]]）：整块复制，副本落在块尾。 */
	canDuplicateTask(): boolean;
	duplicateTask(line: number): Promise<void>;
	duplicateSelectedTask(): Promise<void>;
	/** 右键菜单批量创建副本：各块各自一份，一次写盘。 */
	duplicateTasks(lines: readonly number[]): Promise<void>;
	/** 跨任务文件搬运（[[Plan-20261031-205655]] §四.8）：命令门禁 / 选择器入口。 */
	canMoveSelectedTaskToFile(): boolean;
	promptMoveSelectedTaskToFile(): void;
	promptMoveTaskToFile(line: number): void;
	/** 右键菜单批量移动：整组通道，按 DOM 顺序追加到目标节末。 */
	promptMoveTasksToFile(lines: readonly number[]): void;

	// ---- 薄代理方法：多选（[[Plan-20261101-054951]] §四.3a）----
	/** 一次性写入锚点 + 成员（框选收尾 / 收窄的唯一入口）。 */
	setMultiSelection(anchor: number | null, members: readonly number[]): void;
	/** ⌘/Ctrl 点选：按当前 DOM 顺序切换 `line` 的成员资格。 */
	toggleMulti(line: number): void;
	/**
	 * `Shift`+点击：从锚点连选到 `line`（锚点不动）。
	 * 返回 `false` = 未消费（门禁不通过 / 区间不成立），调用方落回普通点选。
	 */
	extendMulti(line: number): boolean;
	/** 当前选择数量（1 = 纯单选，0 = 无选中）。 */
	activeMultiCount(): number;
	/** 该行是否属于附加成员集合（锚点不算）。 */
	isMultiSelected(line: number): boolean;
	/** Esc / 普通点击：收窄为锚点单选；返回是否真的收窄过。 */
	collapseMulti(): boolean;
	/** 多选批量删除（统一 `ConfirmModal` + 一次原子写）。 */
	deleteMultiSelected(): Promise<void>;

	// ---- 薄代理方法：内联编辑（标题） ----
	beginEdit(
		line: number,
		caretOffset?: number | null,
		point?: EditCaretPoint | null,
	): Promise<void>;
	commitEdit(): Promise<void>;
	destroyActiveEditor(): void;
	refreshCardActions(line: number): void;
	refreshCard(line: number): void;
	/** 按视图状态重画该卡的润色状态条（`queryCard` 未命中时静默）。 */
	refreshPolishStatus(line: number): void;
	autosaveEdit(): Promise<void>;

	// ---- 薄代理方法：续行编辑 ----
	beginContinuationEdit(
		line: number,
		point?: EditCaretPoint | null,
	): Promise<void>;
	beginNewContinuationEdit(line: number): Promise<void>;
	onContinuationEnter(cm: EditorView): boolean;
	onContinuationDeleteEmpty(): boolean;
	onContinuationEscape(): void;
	commitContinuationEdit(forceEmpty?: boolean): Promise<void>;
	destroyContinuationEditor(): void;
	autosaveContinuation(): Promise<void>;

	// ---- 薄代理方法：Section 编辑 ----
	beginSectionEdit(
		startLine: number,
		point?: EditCaretPoint | null,
	): Promise<void>;
	commitSectionEdit(): Promise<void>;
	destroySectionEditor(): void;
	autosaveSection(): Promise<void>;
	/** 整节删除（二次确认 + 写盘 + 行号迁移 + 重绘）。 */
	deleteSection(startLine: number, title: string): Promise<void>;

	// ---- 薄代理方法：Section 标题就地编辑 ----
	beginSectionTitleEdit(startLine: number): Promise<void>;
	commitSectionTitleEdit(): Promise<void>;
	destroySectionTitleEditor(): void;

	// ---- 薄代理方法：编辑器事件处理 ----
	onEditorEscape(): void;
	onEditorSoftBreak(cm: EditorView): boolean;
	onEditorEnter(cm: EditorView, shiftKey: boolean): boolean;
	onEditorDeleteEmpty(): boolean;
	onEditorIndent(delta: number): boolean;
	/** 动作占位符语义键：卡片编辑器（Enter / Tab / Escape 等）。 */
	pressCardEditorKey(
		spec: EntryTemplateKeySpec,
		cm: EditorView,
	): Promise<boolean>;
	/** 动作占位符语义键：续写区编辑器。 */
	pressContinuationEditorKey(
		spec: EntryTemplateKeySpec,
		cm: EditorView,
	): Promise<boolean>;
	/** 动作占位符语义键：Section 编辑器。 */
	pressSectionEditorKey(
		spec: EntryTemplateKeySpec,
		cm: EditorView,
	): Promise<boolean>;
	runLineAction(
		line: number,
		originalLine: string,
		transform: TaskLineTransform,
		nextEditLine: number | null,
		options?: {
			swallowContinuations?: boolean;
			insertAfterContinuations?: boolean;
			animateRecentSwap?: boolean;
			caretOffset?: number | null;
		},
	): Promise<void>;
	applyOutcome(outcome: CommitOutcome): void;
	syncCommittedContent(outcome: CommitOutcome): void;
	toggleTask(line: number, cardEl: HTMLElement): Promise<void>;

	// ---- 薄代理方法：任务命令 ----
	triggerAddTask(context?: ToolbarButtonClickContext): void;
	addTask(): Promise<void>;
	/** 文末新增同级 Section（默认标题）并进入该节标题编辑态。 */
	addSection(): Promise<void>;
	insertEntryTemplate(): Promise<void>;
	/** 基于剪贴板文本在当前任务视图创建任务（[[Plan-20261218-092854]]）。 */
	createTaskFromClipboard(): Promise<void>;
	/** 基于剪贴板文本在当前任务视图应用条目模板（[[Plan-20261218-092854]]）。 */
	insertEntryTemplateFromClipboard(): Promise<void>;
	/** 卡片右键「基于此条目创建条目模板」（[[Plan-20261204-063321]] §2.5）。 */
	createEntryTemplateFromEntry(lines: readonly number[]): Promise<void>;
	/** 卡片右键「基于交付物使用条目模板」（[[Plan-20261215-055616]]）。 */
	createTaskFromDeliverable(lines: readonly number[]): Promise<void>;
	/** 命令面板 / 快捷键门禁：任务视图可写且有且仅有一张选中卡。 */
	canCreateTaskFromDeliverable(): boolean;
	/** 命令面板 / 快捷键入口：基于当前选中卡的交付物使用条目模板。 */
	createTaskFromDeliverableFromSelection(): Promise<void>;
	// ---- 薄代理方法：笔记级右键菜单的视图动作（[[Plan-20261103-155712]]）----
	/** 与命令面板 `itc-insert-entry-template` 同一门禁（`file !== null && supportsInlineEdit()`）。 */
	canInsertEntryTemplate(): boolean;
	/** 命令面板「导出任务视图为图片」的同一实现（写库内附件目录）。 */
	exportAsImage(): Promise<void>;
	/** 命令面板「复制任务视图图片到剪贴板」的同一实现（恒 PNG，桌面回退 Electron）。 */
	copyImageToClipboard(): Promise<void>;
	resolveCurrentProjectNames(): string[];
	/** 任务笔记右键「移动到其他项目」门禁（无文件 / 只读 → 置灰，不隐藏）。 */
	canMoveToProject(): boolean;
	/** 任务笔记右键「移动到其他项目」执行（委派给 plugin 编排）。 */
	moveCurrentTaskNoteToProject(): Promise<void>;
	runTask(): Promise<void>;
	canMarkAllTasksDone(): boolean;
	markAllTasksDone(): Promise<void>;

	// ---- 薄代理方法：外部写回窗口 ----
	flushInlineEdits(): Promise<void>;

	// ---- 薄代理方法：共用小工具 ----
	lineAt(index: number): string;
	countContinuationLines(line: number): number;
	queryCard(line: number): HTMLElement | null;
}
