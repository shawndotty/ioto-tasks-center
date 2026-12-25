/**
 * 「时段轨迹」只读视图（[[Plan-20261225-223738]] §3.2 / §4 P2–P3）。
 *
 * 按「时间段 → 项目 → 任务文件 → 输入/输出/成果/其他」三层折叠树通揽项目状态；
 * 外观跟随 8 档 `appearanceStyle`，入口仅命令面板。
 */

import {
	ItemView,
	TFile,
	type HoverPopover,
	type WorkspaceLeaf,
} from 'obsidian';

import { t } from '../../lang/helpter';
import {
	PERIOD_TRACE_CATEGORIES,
	encodePeriodTraceFilter,
	resolvePeriodTraceBounds,
	type PeriodTraceCategory,
	type PeriodTraceFilter,
	type PeriodTraceSnapshot,
} from '../../tasks-center/period-trace-model';
import {
	toLocalDateString,
	type TaskTimeField,
} from '../../tasks-center/task-time-range';
import { applyAppearanceStyleClasses } from '../appearance-style';
import { IOTO_TASKS_CENTER_TASK_HOVER_SOURCE_ID, shouldTriggerTaskHoverPreview } from '../task-hover-preview';
import {
	ensurePreviewLeafFor,
	findLeafByIdIn,
	isLeafAvailableIn,
} from '../tasks-center/preview-leaf';
import {
	openTaskInPreviewLeaf,
	openTaskInTab,
	type TaskPreviewOpenHost,
} from '../task-preview-open';
import { resolveTaskOpenTargetFromMouse } from '../tasks-center/task-open-target';
import { getWorkspaceLeafId } from '../tasks-center/constants';
import type { TaskViewAppearanceStyle } from '../../settings-types';
import {
	IOTO_PERIOD_TRACE_VIEW_TYPE,
	PERIOD_TRACE_FILTER_STORAGE_KEY,
	PERIOD_TRACE_LOADING_RENDER_DELAY_MS,
	DEFAULT_PERIOD_TRACE_VIEW_STATE,
	encodePeriodTraceState,
	mergePeriodTraceViewState,
	parsePeriodTraceViewState,
} from './constants';
import type { PeriodTraceViewContext } from './context';
import { loadPeriodTraceSnapshot } from './data-loader';
import { buildPeriodTraceHeader, type PeriodTraceHeaderHandle } from './header';
import { PeriodTraceTimeControls } from './time-controls';
import { renderPeriodTraceTree } from './tree-renderer';

export interface PeriodTraceDeps {
	getTasksRootPath(): string;
	getInputRootPath(): string;
	getOutputRootPath(): string;
	getOutcomeRootPath(): string;
	getHiddenProjectNames(): string[];
	getAppearanceStyle(): TaskViewAppearanceStyle;
	getUseIOTOTaskViewAsDefault(): boolean;
}

export class IOTOPeriodTraceView
	extends ItemView
	implements PeriodTraceViewContext, TaskPreviewOpenHost
{
	previewLeaf: WorkspaceLeaf | null = null;
	openedTaskPath: string | null = null;
	readonly hoverPreviewParent: { hoverPopover: HoverPopover | null } = {
		hoverPopover: null,
	};

	private filter: PeriodTraceFilter = { ...DEFAULT_PERIOD_TRACE_VIEW_STATE.filter };
	private collapsedProjectNames = new Set<string>();
	private expandedTaskPaths = new Set<string>();
	private readonly expandedOutOfBounds = new Set<string>();
	private snapshot: PeriodTraceSnapshot | null = null;
	private rootMissing = false;
	private loadToken = 0;
	private loadingTimer: number | null = null;
	private loadingVisible = false;

	private headerHandle: PeriodTraceHeaderHandle | null = null;
	private bodyEl: HTMLElement | null = null;
	private timeControls: PeriodTraceTimeControls | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly deps: PeriodTraceDeps,
	) {
		super(leaf);
		this.navigation = true;
	}

	getViewType(): string {
		return IOTO_PERIOD_TRACE_VIEW_TYPE;
	}

	getDisplayText(): string {
		return t('periodTrace.view.title');
	}

	getIcon(): string {
		return 'calendar-clock';
	}

	getState(): Record<string, unknown> {
		return {
			...super.getState(),
			...encodePeriodTraceState({
				filter: this.filter,
				collapsedProjectNames: [...this.collapsedProjectNames],
				expandedTaskPaths: [...this.expandedTaskPaths],
			}),
			previewLeafId: getWorkspaceLeafId(this.previewLeaf) ?? undefined,
		};
	}

	async setState(state: unknown): Promise<void> {
		const parsed = parsePeriodTraceViewState(state);
		const fallback = this.readFallback();
		const merged = mergePeriodTraceViewState(
			{
				filter: fallback.filter ?? this.filter,
				collapsedProjectNames:
					fallback.collapsedProjectNames ?? [...this.collapsedProjectNames],
				expandedTaskPaths:
					fallback.expandedTaskPaths ?? [...this.expandedTaskPaths],
			},
			parsed,
		);
		this.filter = merged.filter;
		this.collapsedProjectNames = new Set(merged.collapsedProjectNames);
		this.expandedTaskPaths = new Set(merged.expandedTaskPaths);
		this.writeFallback();
		const previewLeafId =
			state && typeof state === 'object' &&
			typeof (state as Record<string, unknown>).previewLeafId === 'string'
				? (state as Record<string, unknown>).previewLeafId as string
				: '';
		this.previewLeaf = previewLeafId
			? findLeafByIdIn(this.app, previewLeafId)
			: null;

		if (!this.contentEl.isConnected) return;
		this.render();
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass('ioto-pt-view');
		this.contentEl.setAttr('data-view', 'period-trace');
		this.applyAppearanceStyle();
		this.buildShell();
		this.render();
		void this.reload().catch((error: unknown) => {
			console.error('[IOTO Task Center] 时段轨迹首轮扫描失败', error);
		});
	}

	async onClose(): Promise<void> {
		this.clearLoadingTimer();
		this.timeControls?.destroy();
		this.timeControls = null;
		this.contentEl.empty();
	}

	async refreshFromVaultChange(): Promise<void> {
		await this.reload();
	}

	async handleSettingsChange(): Promise<void> {
		this.applyAppearanceStyle();
		await this.reload();
	}

	applyAppearanceStyle(): void {
		applyAppearanceStyleClasses(
			this.contentEl,
			this.deps.getAppearanceStyle(),
		);
	}

	// --- PeriodTraceViewContext ---

	getFilter(): PeriodTraceFilter {
		return this.filter;
	}

	getField(): TaskTimeField {
		return resolvePeriodTraceBounds(this.filter, Date.now()).field;
	}

	getSnapshot(): PeriodTraceSnapshot | null {
		return this.snapshot;
	}

	isProjectCollapsed(projectName: string): boolean {
		return this.collapsedProjectNames.has(projectName);
	}

	isTaskExpanded(taskPath: string): boolean {
		return this.expandedTaskPaths.has(taskPath);
	}

	isOutOfBoundsExpanded(
		taskPath: string,
		category: PeriodTraceCategory,
	): boolean {
		return this.expandedOutOfBounds.has(`${taskPath}::${category}`);
	}

	toggleProject(projectName: string): void {
		if (this.collapsedProjectNames.has(projectName)) {
			this.collapsedProjectNames.delete(projectName);
		} else {
			this.collapsedProjectNames.add(projectName);
		}
		this.persistState();
		this.render();
	}

	toggleTask(taskPath: string): void {
		if (this.expandedTaskPaths.has(taskPath)) {
			this.expandedTaskPaths.delete(taskPath);
		} else {
			this.expandedTaskPaths.add(taskPath);
		}
		this.persistState();
		this.render();
	}

	toggleOutOfBounds(taskPath: string, category: PeriodTraceCategory): void {
		const key = `${taskPath}::${category}`;
		if (this.expandedOutOfBounds.has(key)) {
			this.expandedOutOfBounds.delete(key);
		} else {
			this.expandedOutOfBounds.add(key);
		}
		this.render();
	}

	setAllExpanded(expanded: boolean): void {
		this.collapsedProjectNames.clear();
		this.expandedTaskPaths.clear();
		const projects = this.snapshot?.projects ?? [];
		for (const project of projects) {
			if (!expanded) this.collapsedProjectNames.add(project.name);
			for (const task of project.tasks) {
				if (expanded) this.expandedTaskPaths.add(task.path);
			}
		}
		this.persistState();
		this.render();
	}

	setFilter(filter: PeriodTraceFilter): void {
		this.filter = filter;
		this.persistState();
		void this.reload();
	}

	setField(field: TaskTimeField): void {
		const nowMs = Date.now();
		if (this.filter.kind === 'custom') {
			this.setFilter({ ...this.filter, field });
			return;
		}
		const bounds = resolvePeriodTraceBounds(this.filter, nowMs);
		const start =
			bounds.startMs === undefined
				? toLocalDateString(nowMs - 14 * 24 * 60 * 60 * 1000)
				: toLocalDateString(bounds.startMs);
		const end = toLocalDateString(bounds.endMs ?? nowMs);
		this.setFilter({ kind: 'custom', field, start, end });
	}

	refresh(): void {
		void this.reload();
	}

	openTimeRangeEditor(anchorEl: HTMLElement): void {
		if (!this.timeControls) {
			this.timeControls = new PeriodTraceTimeControls(this);
		}
		this.timeControls.openEditor(anchorEl);
	}

	async openLink(
		path: string,
		kind: 'task' | 'note',
		mods: MouseEvent | null,
	): Promise<void> {
		if (mods && (mods.metaKey || mods.ctrlKey)) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) {
				const leaf = this.app.workspace.getLeaf('tab');
				await leaf.openFile(file, { active: true });
			}
			return;
		}
		if (kind === 'task') {
			const target = mods ? resolveTaskOpenTargetFromMouse(mods) : 'adjacent-preview';
			const result =
				target === 'adjacent-preview'
					? await openTaskInPreviewLeaf(this, path)
					: await openTaskInTab(this, path, target);
			if (result.status === 'missing') {
				await this.app.workspace.openLinkText(path, '', false);
			}
			return;
		}
		// 普通笔记走预览叶：不能用 openLinkText(path, '', false)，
		// 它会把当前自定义视图叶直接换成 MarkdownView，导致时段轨迹消失。
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			const leaf = this.ensurePreviewLeaf();
			await leaf.openFile(file, { active: true });
			return;
		}
		await this.app.workspace.openLinkText(path, '', false);
	}

	triggerHoverPreview(
		event: MouseEvent,
		targetEl: HTMLElement,
		path: string,
	): void {
		this.app.workspace.trigger('hover-link', {
			event,
			source: IOTO_TASKS_CENTER_TASK_HOVER_SOURCE_ID,
			hoverParent: this.hoverPreviewParent,
			targetEl,
			linktext: path,
			sourcePath: path,
		});
	}

	// --- TaskPreviewOpenHost ---

	isLeafAvailable(leaf: WorkspaceLeaf): boolean {
		return isLeafAvailableIn(this.app, leaf);
	}

	ensurePreviewLeaf(): WorkspaceLeaf {
		return ensurePreviewLeafFor(this);
	}

	getTasksRootPath(): string {
		return this.deps.getTasksRootPath();
	}

	getUseIOTOTaskViewAsDefault(): boolean {
		return this.deps.getUseIOTOTaskViewAsDefault();
	}

	// --- 内部 ---

	private readFallback(): ReturnType<typeof parsePeriodTraceViewState> {
		try {
			return parsePeriodTraceViewState(
				// eslint-disable-next-line obsidianmd/no-unsupported-api -- 同 filter-storage.ts：低版本静默降级到 leaf 状态
				this.app.loadLocalStorage(PERIOD_TRACE_FILTER_STORAGE_KEY),
			);
		} catch {
			return {};
		}
	}

	private writeFallback(): void {
		try {
			// eslint-disable-next-line obsidianmd/no-unsupported-api -- 同 filter-storage.ts：低版本静默降级到 leaf 状态
			this.app.saveLocalStorage(
				PERIOD_TRACE_FILTER_STORAGE_KEY,
				encodePeriodTraceState({
					filter: this.filter,
					collapsedProjectNames: [...this.collapsedProjectNames],
					expandedTaskPaths: [...this.expandedTaskPaths],
				}),
			);
		} catch {
			// localStorage 不可用 / 配额错误：静默降级到 leaf 状态。
		}
	}

	private persistState(): void {
		this.writeFallback();
		this.app.workspace.requestSaveLayout();
	}

	private async reload(): Promise<void> {
		const token = ++this.loadToken;
		if (this.snapshot === null && !this.rootMissing && this.loadingTimer === null) {
			this.loadingTimer = window.setTimeout(() => {
				this.loadingTimer = null;
				if (token !== this.loadToken) return;
				this.loadingVisible = true;
				this.render();
			}, PERIOD_TRACE_LOADING_RENDER_DELAY_MS);
		}

		const result = await loadPeriodTraceSnapshot(
			this.app,
			{
				tasksRootPath: this.deps.getTasksRootPath(),
				inputRootPath: this.deps.getInputRootPath(),
				outputRootPath: this.deps.getOutputRootPath(),
				outcomeRootPath: this.deps.getOutcomeRootPath(),
				hiddenProjectNames: this.deps.getHiddenProjectNames(),
			},
			this.filter,
		);
		if (token !== this.loadToken) return;
		this.clearLoadingTimer();
		this.loadingVisible = false;
		this.rootMissing = result.status === 'root-missing';
		this.snapshot = result.snapshot;
		// 只保留仍存在的展开 / 收起集合，避免脏路径堆积。
		const validProjects = new Set(
			this.snapshot?.projects.map((p) => p.name) ?? [],
		);
		const validTasks = new Set(
			this.snapshot?.projects.flatMap((p) => p.tasks.map((t) => t.path)) ?? [],
		);
		this.collapsedProjectNames = new Set(
			[...this.collapsedProjectNames].filter((name) => validProjects.has(name)),
		);
		this.expandedTaskPaths = new Set(
			[...this.expandedTaskPaths].filter((path) => validTasks.has(path)),
		);
		this.render();
	}

	private clearLoadingTimer(): void {
		if (this.loadingTimer !== null) {
			window.clearTimeout(this.loadingTimer);
			this.loadingTimer = null;
		}
	}

	private buildShell(): void {
		const root = this.contentEl;
		root.empty();
		this.headerHandle = buildPeriodTraceHeader(root, this);
		this.bodyEl = root.createDiv({ cls: 'ioto-pt-body' });
		this.bindBodyEvents(this.bodyEl);
	}

	private bindBodyEvents(bodyEl: HTMLElement): void {
		bodyEl.addEventListener('click', (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof HTMLElement)) return;
			const openEl = target.closest<HTMLElement>('[data-pt-open]');
			if (openEl) {
				event.preventDefault();
				event.stopPropagation();
				const path = openEl.dataset.ptOpen;
				const kind = openEl.dataset.ptKind === 'task' ? 'task' : 'note';
				if (path) void this.openLink(path, kind, event);
				return;
			}
			const actionEl = target.closest<HTMLElement>('[data-pt-action]');
			if (!actionEl) return;
			const action = actionEl.dataset.ptAction;
			if (action === 'toggle-project' && actionEl.dataset.project) {
				this.toggleProject(actionEl.dataset.project);
			} else if (action === 'toggle-task' && actionEl.dataset.task) {
				this.toggleTask(actionEl.dataset.task);
			} else if (
				action === 'toggle-more' &&
				actionEl.dataset.task &&
				actionEl.dataset.category
			) {
				const category = actionEl.dataset.category;
				if ((PERIOD_TRACE_CATEGORIES as readonly string[]).includes(category)) {
					this.toggleOutOfBounds(
						actionEl.dataset.task,
						category as PeriodTraceCategory,
					);
				}
			}
		});

		bodyEl.addEventListener('mouseover', (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof HTMLElement)) return;
			const openEl = target.closest<HTMLElement>('[data-pt-open]');
			if (!openEl) return;
			const path = openEl.dataset.ptOpen;
			if (!path) return;
			const rowEl = openEl.closest<HTMLElement>('.ioto-pt-task') ?? openEl;
			if (!shouldTriggerTaskHoverPreview(event, rowEl)) return;
			this.triggerHoverPreview(event, openEl, path);
		});

		bodyEl.addEventListener('keydown', (event: KeyboardEvent) => {
			if (event.key !== 'Enter' && event.key !== ' ') return;
			const target = event.target;
			if (!(target instanceof HTMLElement)) return;
			const openEl = target.closest<HTMLElement>('[data-pt-open]');
			const path = openEl?.dataset.ptOpen;
			if (!path) return;
			event.preventDefault();
			void this.openLink(path, openEl?.dataset.ptKind === 'task' ? 'task' : 'note', null);
		});
	}

	private render(): void {
		const root = this.contentEl;
		root.dataset.timeFilter = encodePeriodTraceFilter(this.filter);
		root.dataset.scanStatus = this.rootMissing
			? 'root-missing'
			: this.snapshot
				? 'ready'
				: this.loadingVisible
					? 'loading'
					: 'idle';
		if (!this.headerHandle || !this.bodyEl) return;
		this.headerHandle.update();
		renderPeriodTraceTree(this.bodyEl, this.snapshot, this);
	}
}
