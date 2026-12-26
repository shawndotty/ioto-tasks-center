/**
 * 「时段轨迹」只读视图（[[Plan-20261225-223738]] §3.2 / §4 P2–P3）。
 *
 * 按「时间段 → 项目卡片墙 → 单项目任务卡片 → 单任务关联清单」三级卡片下钻
 * 通揽项目状态；外观跟随 8 档 `appearanceStyle`，入口仅命令面板。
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
	applyPeriodTraceField,
	encodePeriodTraceFilter,
	prunePeriodTraceDrill,
	resolvePeriodTraceBounds,
	type PeriodTraceCategory,
	type PeriodTraceDrill,
	type PeriodTraceFilter,
	type PeriodTraceSnapshot,
} from '../../tasks-center/period-trace-model';
import type { TaskTimeField } from '../../tasks-center/task-time-range';
import { peekNoteBody } from '../../tasks-center/note-body-cache';
import { indexNoteBodies } from '../../tasks-center/note-body-indexer';
import {
	collectPeriodTraceLinkBodyCandidates,
	collectPeriodTraceTaskBodyCandidates,
	hasPeriodTraceQuery,
} from '../../tasks-center/period-trace-search';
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
import {
	renderPeriodTraceBreadcrumb,
	renderPeriodTraceCards,
} from './card-renderer';
import { loadPeriodTraceSnapshot } from './data-loader';
import { buildPeriodTraceHeader, type PeriodTraceHeaderHandle } from './header';
import { PeriodTraceSearchBar } from './search-bar';
import { PeriodTraceTimeControls } from './time-controls';

const PERIOD_TRACE_MAX_BODY_CHARS = 2_000_000;
const PERIOD_TRACE_INDEX_REFRESH_MS = 150;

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
	private drill: PeriodTraceDrill = { ...DEFAULT_PERIOD_TRACE_VIEW_STATE.drill };
	private readonly expandedOutOfBounds = new Set<string>();
	private selectedLinkCategory: PeriodTraceCategory | null = null;
	private snapshot: PeriodTraceSnapshot | null = null;
	private rootMissing = false;
	private loadToken = 0;
	private loadingTimer: number | null = null;
	private loadingVisible = false;

	private headerHandle: PeriodTraceHeaderHandle | null = null;
	private bodyEl: HTMLElement | null = null;
	private breadcrumbEl: HTMLElement | null = null;
	private listEl: HTMLElement | null = null;
	private searchBar: PeriodTraceSearchBar | null = null;
	private timeControls: PeriodTraceTimeControls | null = null;
	private searchQuery = '';
	private bodyIndexToken = 0;
	private bodyIndexing = false;
	private indexRefreshTimer: number | null = null;
	private readonly bodyCache = new Map<
		string,
		{ mtime: number; size: number; body: string }
	>();
	private bodyCacheChars = 0;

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
				drill: this.drill,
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
				drill: fallback.drill ?? this.drill,
			},
			parsed,
		);
		this.filter = merged.filter;
		this.drill = merged.drill;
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
		this.clearIndexRefreshTimer();
		this.bodyIndexToken += 1;
		this.bodyIndexing = false;
		this.timeControls?.destroy();
		this.timeControls = null;
		this.searchBar?.destroy();
		this.searchBar = null;
		this.breadcrumbEl = null;
		this.listEl = null;
		this.bodyEl = null;
		this.bodyCache.clear();
		this.bodyCacheChars = 0;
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

	getDrill(): PeriodTraceDrill {
		return this.drill;
	}

	enterProject(projectName: string): void {
		this.drill = { level: 'project', project: projectName };
		this.selectedLinkCategory = null;
		this.resetSearch();
		this.persistState();
		this.render();
		if (this.bodyEl) this.bodyEl.scrollTop = 0;
	}

	enterTask(projectName: string, taskPath: string): void {
		this.drill = { level: 'task', project: projectName, task: taskPath };
		this.selectedLinkCategory = null;
		this.resetSearch();
		this.persistState();
		this.render();
		if (this.bodyEl) this.bodyEl.scrollTop = 0;
	}

	goToProjects(): void {
		this.drill = { level: 'projects' };
		this.selectedLinkCategory = null;
		this.resetSearch();
		this.persistState();
		this.render();
		if (this.bodyEl) this.bodyEl.scrollTop = 0;
	}

	back(): void {
		if (this.drill.level === 'task') {
			this.drill = { level: 'project', project: this.drill.project };
		} else if (this.drill.level === 'project') {
			this.drill = { level: 'projects' };
		} else {
			return;
		}
		this.selectedLinkCategory = null;
		this.resetSearch();
		this.persistState();
		this.render();
		if (this.bodyEl) this.bodyEl.scrollTop = 0;
	}

	isOutOfBoundsExpanded(
		taskPath: string,
		category: PeriodTraceCategory,
	): boolean {
		return this.expandedOutOfBounds.has(`${taskPath}::${category}`);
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

	getSelectedLinkCategory(): PeriodTraceCategory | null {
		return this.selectedLinkCategory;
	}

	selectLinkCategory(category: PeriodTraceCategory): void {
		if (this.selectedLinkCategory === category) return;
		this.selectedLinkCategory = category;
		this.render();
		if (this.bodyEl) this.bodyEl.scrollTop = 0;
	}

	setFilter(filter: PeriodTraceFilter): void {
		this.filter = filter;
		this.persistState();
		this.contentEl.dataset.timeFilter = encodePeriodTraceFilter(this.filter);
		this.headerHandle?.update();
		void this.reload();
	}

	setField(field: TaskTimeField): void {
		const next = applyPeriodTraceField(this.filter, field);
		if (encodePeriodTraceFilter(next) === encodePeriodTraceFilter(this.filter)) {
			return;
		}
		this.setFilter(next);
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

	getSearchQuery(): string {
		return this.searchQuery;
	}

	setSearchQuery(query: string): void {
		if (query === this.searchQuery) return;
		this.searchQuery = query;
		this.bodyIndexing = false;
		this.bodyIndexToken += 1;
		this.clearIndexRefreshTimer();
		this.render();
		void this.ensureBodyIndex();
	}

	getBody(path: string): string | undefined {
		const entry = this.bodyCache.get(path);
		if (!entry) return undefined;
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			this.dropBody(path);
			return undefined;
		}
		if (file.stat.mtime !== entry.mtime || file.stat.size !== entry.size) {
			this.dropBody(path);
			return undefined;
		}
		return entry.body;
	}

	isBodyIndexing(): boolean {
		return this.bodyIndexing;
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
					drill: this.drill,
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
		// 刷新保留当前层级；仅当快照就位时按存在性剪枝，绝不重置为 L1。
		if (this.snapshot) {
			this.drill = prunePeriodTraceDrill(this.drill, this.snapshot);
		}
		// 刷新保留查询；取消旧索引轮后按当前层级重算候选。
		this.bodyIndexing = false;
		this.bodyIndexToken += 1;
		this.clearIndexRefreshTimer();
		this.render();
		void this.ensureBodyIndex();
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
		this.breadcrumbEl = this.bodyEl.createDiv({ cls: 'ioto-pt-breadcrumb-host' });
		this.searchBar = new PeriodTraceSearchBar(this.bodyEl, this);
		this.listEl = this.bodyEl.createDiv({ cls: 'ioto-pt-list' });
		this.bindBodyEvents(this.bodyEl);
	}

	private bindBodyEvents(bodyEl: HTMLElement): void {
		const toEl = (node: EventTarget | null): HTMLElement | null =>
			node instanceof HTMLElement
				? node
				: node instanceof Element
					? node.parentElement
					: null;

		bodyEl.addEventListener('click', (event: MouseEvent) => {
			const target = toEl(event.target);
			if (!target) return;
			if (event.metaKey || event.ctrlKey) {
				const el = target.closest<HTMLElement>('[data-pt-open], [data-pt-drill]');
				if (!el) return;
				const path = el.dataset.ptOpen ?? el.dataset.ptPath;
				if (!path) return;
				event.preventDefault();
				event.stopPropagation();
				void this.openLink(
					path,
					el.dataset.ptKind === 'task' ? 'task' : 'note',
					event,
				);
				return;
			}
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
			if (actionEl) {
				const action = actionEl.dataset.ptAction;
				if (action === 'back') {
					this.back();
					return;
				}
				if (action === 'home') {
					this.goToProjects();
					return;
				}
				if (action === 'project' && actionEl.dataset.ptProject) {
					this.enterProject(actionEl.dataset.ptProject);
					return;
				}
				if (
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
					return;
				}
				if (action === 'select-category' && actionEl.dataset.category) {
					const category = actionEl.dataset.category;
					if ((PERIOD_TRACE_CATEGORIES as readonly string[]).includes(category)) {
						this.selectLinkCategory(category as PeriodTraceCategory);
					}
					return;
				}
				if (action === 'clear-search') {
					this.searchBar?.setValue('');
					this.setSearchQuery('');
					return;
				}
			}
			const drillEl = target.closest<HTMLElement>('[data-pt-drill]');
			if (!drillEl) return;
			const drill = drillEl.dataset.ptDrill;
			if (drill === 'project' && drillEl.dataset.ptName) {
				this.enterProject(drillEl.dataset.ptName);
			} else if (
				drill === 'task' &&
				drillEl.dataset.ptProject &&
				drillEl.dataset.ptPath
			) {
				this.enterTask(drillEl.dataset.ptProject, drillEl.dataset.ptPath);
			}
		});

		bodyEl.addEventListener('mouseover', (event: MouseEvent) => {
			const target = toEl(event.target);
			if (!target) return;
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
			const target = toEl(event.target);
			if (!target) return;
			const openEl = target.closest<HTMLElement>('[data-pt-open]');
			const path = openEl?.dataset.ptOpen;
			if (path) {
				event.preventDefault();
				void this.openLink(path, openEl?.dataset.ptKind === 'task' ? 'task' : 'note', null);
				return;
			}
			// L1 卡片是 button，Enter/Space 由原生 click 下钻；L2 是 div[role=button]，需显式处理。
			const drillEl = target.closest<HTMLElement>('[data-pt-drill]');
			if (!drillEl || drillEl.tagName === 'BUTTON') return;
			event.preventDefault();
			if (drillEl.dataset.ptDrill === 'task' && drillEl.dataset.ptProject && drillEl.dataset.ptPath) {
				this.enterTask(drillEl.dataset.ptProject, drillEl.dataset.ptPath);
			}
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
		if (
			!this.headerHandle ||
			!this.bodyEl ||
			!this.breadcrumbEl ||
			!this.listEl
		) {
			return;
		}
		this.headerHandle.update();
		this.listEl.dataset.drillLevel = this.drill.level;
		renderPeriodTraceBreadcrumb(this.breadcrumbEl, this.snapshot, this);
		const summary = renderPeriodTraceCards(this.listEl, this.snapshot, this);
		if (!this.searchBar) return;
		this.searchBar.setVisible(summary.searchVisible);
		this.searchBar.setClearVisible(summary.clearVisible);
		if (summary.clearVisible) {
			let meta = t('periodTrace.search.count', [
				String(summary.matched),
				String(summary.total),
			]);
			if (this.isBodyIndexing()) {
				meta = `${meta} · ${t('periodTrace.search.indexing')}`;
			}
			this.searchBar.setMeta(meta, true);
		} else {
			this.searchBar.setMeta('', false);
		}
	}

	private resetSearch(): void {
		this.searchQuery = '';
		this.bodyIndexToken += 1;
		this.bodyIndexing = false;
		this.clearIndexRefreshTimer();
		this.searchBar?.setValue('');
	}

	private dropBody(path: string): void {
		const entry = this.bodyCache.get(path);
		if (!entry) return;
		this.bodyCache.delete(path);
		this.bodyCacheChars -= entry.body.length;
	}

	private putBody(path: string, file: TFile, body: string): void {
		if (body.length > PERIOD_TRACE_MAX_BODY_CHARS) return;
		this.dropBody(path);
		this.bodyCache.set(path, {
			mtime: file.stat.mtime,
			size: file.stat.size,
			body,
		});
		this.bodyCacheChars += body.length;
		while (
			this.bodyCacheChars > PERIOD_TRACE_MAX_BODY_CHARS &&
			this.bodyCache.size > 0
		) {
			const oldest = this.bodyCache.keys().next().value;
			if (oldest === undefined) break;
			this.dropBody(oldest);
		}
	}

	private collectBodyCandidates(query: string): string[] {
		const snapshot = this.snapshot;
		if (!snapshot) return [];
		const drill = this.drill;
		if (drill.level === 'projects') return [];
		const project = snapshot.projects.find((p) => p.name === drill.project);
		if (!project) return [];
		const getBody = (path: string): string | undefined => this.getBody(path);
		if (drill.level === 'project') {
			return collectPeriodTraceTaskBodyCandidates(
				project.tasks,
				getBody,
				query,
			);
		}
		const task = project.tasks.find((item) => item.path === drill.task);
		if (!task) return [];
		const links = PERIOD_TRACE_CATEGORIES.flatMap(
			(category) => task.links[category],
		);
		return collectPeriodTraceLinkBodyCandidates(links, getBody, query);
	}

	private async ensureBodyIndex(): Promise<void> {
		const query = this.searchQuery;
		if (
			!this.snapshot ||
			!hasPeriodTraceQuery(query) ||
			this.drill.level === 'projects'
		) {
			this.bodyIndexing = false;
			return;
		}
		const paths = this.collectBodyCandidates(query);
		if (paths.length === 0) {
			this.bodyIndexing = false;
			return;
		}
		const token = ++this.bodyIndexToken;
		this.bodyIndexing = true;
		this.render();
		try {
			await indexNoteBodies<TFile>({
				paths,
				resolveFile: (path) => {
					const file = this.app.vault.getAbstractFileByPath(path);
					return file instanceof TFile &&
						file.extension.toLowerCase() === 'md'
						? file
						: null;
				},
				peekBody: (file) => peekNoteBody(file),
				readBody: (file) => this.app.vault.cachedRead(file),
				isCancelled: () =>
					token !== this.bodyIndexToken || !this.contentEl.isConnected,
				onBody: (path, body) => {
					if (token !== this.bodyIndexToken) return;
					const file = this.app.vault.getAbstractFileByPath(path);
					if (file instanceof TFile) this.putBody(path, file, body);
					this.scheduleIndexRefresh(token);
				},
			});
		} catch (error: unknown) {
			console.error('[IOTO Task Center] 项目轨迹正文索引失败', error);
		}
		if (token !== this.bodyIndexToken) return;
		this.bodyIndexing = false;
		this.clearIndexRefreshTimer();
		this.render();
	}

	private scheduleIndexRefresh(token: number): void {
		if (this.indexRefreshTimer !== null) return;
		this.indexRefreshTimer = window.setTimeout(() => {
			this.indexRefreshTimer = null;
			if (token !== this.bodyIndexToken) return;
			this.render();
		}, PERIOD_TRACE_INDEX_REFRESH_MS);
	}

	private clearIndexRefreshTimer(): void {
		if (this.indexRefreshTimer !== null) {
			window.clearTimeout(this.indexRefreshTimer);
			this.indexRefreshTimer = null;
		}
	}
}
