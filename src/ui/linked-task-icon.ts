/**
 * 非任务笔记 ↔ 任务文件绑定的标签页标题区图标（R2，[[Plan-20261217-213823]] §4.5）。
 *
 * - 自定义图标 `ioto-linked-task`（链接 + 角标，与内置 link 区分）。
 * - 通过 `MarkdownView.addAction` 注入标签页标题区 action，WeakMap 去重。
 * - 监听布局 / 文件 / metadata 变化同步显隐与 tooltip；点击弹出四项菜单。
 */

import {
	MarkdownView,
	Menu,
	addIcon,
	type App,
	type Plugin,
	type TFile,
	type Workspace,
	type WorkspaceWindow,
} from 'obsidian';

import { t } from '../lang/helpter';
import {
	canBindLinkedTaskFile,
	extractActiveSelection,
	resolveLinkedTask,
	type LinkedTaskCommandId,
} from '../tasks-center/linked-task-actions';

export const LINKED_TASK_ICON_ID = 'ioto-linked-task';

const LINKED_TASK_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><g transform="translate(14 14) scale(3)" stroke-width="2.2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></g><circle cx="80" cy="80" r="13" fill="currentColor" stroke="none"/></svg>`;

/** 注册自定义图标（幂等：重复调用只覆盖同一 ID）。 */
export function registerLinkedTaskIcon(): void {
	addIcon(LINKED_TASK_ICON_ID, LINKED_TASK_ICON_SVG);
}

export interface LinkedTaskIconManagerOptions {
	app: App;
	getTasksRootPath: () => string;
	/** 打开菜单（默认 `showAtMouseEvent` 由调用方注入）。 */
	openMenu: (menu: Menu, evt: MouseEvent) => void;
	/** 执行菜单项对应的命令（与已注册命令共用实现）。 */
	runCommand: (
		commandId: LinkedTaskCommandId,
		view: MarkdownView,
		file: TFile,
	) => void;
}

export class LinkedTaskIconManager {
	private readonly actionEls = new WeakMap<MarkdownView, HTMLElement>();
	private readonly extraWorkspaces = new Set<Workspace>();
	private destroyed = false;

	constructor(private readonly options: LinkedTaskIconManagerOptions) {}

	/** 注册工作区 / metadata 事件（经 plugin.registerEvent 随插件卸载自动解绑）。 */
	registerEvents(plugin: Plugin): void {
		const workspace = this.options.app.workspace;
		plugin.registerEvent(
			workspace.on('active-leaf-change', () => this.syncAll()),
		);
		plugin.registerEvent(workspace.on('file-open', () => this.syncAll()));
		plugin.registerEvent(workspace.on('layout-change', () => this.syncAll()));
		plugin.registerEvent(
			workspace.on('window-open', (win) => {
				const popout = (
					win as WorkspaceWindow & { workspace?: Workspace }
				).workspace;
				if (popout) {
					this.extraWorkspaces.add(popout);
					this.registerWorkspaceEvents(plugin, popout);
				}
				this.syncAll();
			}),
		);
		plugin.registerEvent(
			this.options.app.metadataCache.on('changed', () => this.syncAll()),
		);
		plugin.register(() => this.destroy());
		workspace.onLayoutReady(() => {
			if (!this.destroyed) {
				this.syncAll();
			}
		});
	}

	private registerWorkspaceEvents(plugin: Plugin, workspace: Workspace): void {
		try {
			plugin.registerEvent(
				workspace.on('active-leaf-change', () => this.syncAll()),
			);
			plugin.registerEvent(
				workspace.on('file-open', () => this.syncAll()),
			);
			plugin.registerEvent(
				workspace.on('layout-change', () => this.syncAll()),
			);
		} catch {
			// 个别窗口对象不支持事件注册时忽略（仍由主工作区事件兜底）
		}
	}

	/** 对所有已打开的 Markdown 视图同步图标状态（并补注入缺失的 action）。 */
	syncAll(): void {
		if (this.destroyed) {
			return;
		}
		const seen = new Set<MarkdownView>();
		const collect = (workspace: Workspace): void => {
			workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (view instanceof MarkdownView && !seen.has(view)) {
					seen.add(view);
					this.syncView(view);
				}
			});
		};
		collect(this.options.app.workspace);
		for (const workspace of this.extraWorkspaces) {
			collect(workspace);
		}
	}

	/** 同步单个视图的图标显隐与 tooltip。 */
	syncView(view: MarkdownView): void {
		if (this.destroyed) {
			return;
		}
		const actionEl = this.ensureAction(view);
		if (!actionEl) {
			return;
		}

		const file = view.file;
		const tasksRootPath = this.options.getTasksRootPath();
		let linkedFileName: string | null = null;
		if (file && canBindLinkedTaskFile(file, tasksRootPath)) {
			const resolution = resolveLinkedTask(
				this.options.app,
				file,
				tasksRootPath,
			);
			if (resolution.status === 'ok') {
				linkedFileName = resolution.file.basename;
			}
		}

		if (linkedFileName !== null) {
			actionEl.removeClass('is-hidden');
			actionEl.setAttribute(
				'aria-label',
				t('linkedTask.icon.tooltip', [linkedFileName]),
			);
		} else {
			actionEl.addClass('is-hidden');
			actionEl.setAttribute(
				'aria-label',
				t('linkedTask.icon.tooltipUnbound'),
			);
		}
	}

	/** 卸载清理：从已打开的视图移除注入的 action，避免重载后重复图标。 */
	destroy(): void {
		if (this.destroyed) {
			return;
		}
		this.destroyed = true;
		const collect = (workspace: Workspace): void => {
			workspace.iterateAllLeaves((leaf) => {
				const view = leaf.view;
				if (!(view instanceof MarkdownView)) {
					return;
				}
				const actionEl = this.actionEls.get(view);
				if (!actionEl) {
					return;
				}
				actionEl.removeClass('ioto-linked-task-indicator');
				actionEl.remove();
				this.actionEls.delete(view);
			});
		};
		collect(this.options.app.workspace);
		for (const workspace of this.extraWorkspaces) {
			collect(workspace);
		}
		this.extraWorkspaces.clear();
	}

	private ensureAction(view: MarkdownView): HTMLElement | null {
		const existing = this.actionEls.get(view);
		if (existing && existing.isConnected) {
			return existing;
		}
		if (existing) {
			existing.remove();
		}
		const actionEl = view.addAction(
			LINKED_TASK_ICON_ID,
			t('linkedTask.icon.tooltipUnbound'),
			(evt) => this.handleClick(evt, view),
		);
		actionEl.addClass('ioto-linked-task-indicator');
		this.actionEls.set(view, actionEl);
		return actionEl;
	}

	private handleClick(evt: MouseEvent, view: MarkdownView): void {
		evt.preventDefault();
		evt.stopPropagation();

		const file = view.file;
		const tasksRootPath = this.options.getTasksRootPath();
		if (!file || !canBindLinkedTaskFile(file, tasksRootPath)) {
			return;
		}
		const resolution = resolveLinkedTask(
			this.options.app,
			file,
			tasksRootPath,
		);
		if (resolution.status !== 'ok') {
			this.syncView(view);
			return;
		}

		const selectionAvailable =
			view.getMode() === 'source' &&
			extractActiveSelection(view.editor).length > 0;

		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle(t('linkedTask.menu.createTask'))
				.setIcon('list-plus')
				.setDisabled(!selectionAvailable)
				.onClick(() =>
					this.options.runCommand(
						'itc-create-task-from-linked-selection',
						view,
						file,
					),
				),
		);
		menu.addItem((item) =>
			item
				.setTitle(t('linkedTask.menu.useEntryTemplate'))
				.setIcon('file-text')
				.setDisabled(!selectionAvailable)
				.onClick(() =>
					this.options.runCommand(
						'itc-insert-entry-template-from-linked-selection',
						view,
						file,
					),
				),
		);
		menu.addItem((item) =>
			item
				.setTitle(t('linkedTask.menu.changeBinding'))
				.setIcon('link')
				.onClick(() =>
					this.options.runCommand(
						'itc-bind-linked-task',
						view,
						file,
					),
				),
		);
		menu.addItem((item) =>
			item
				.setTitle(t('linkedTask.menu.unbind'))
				.setIcon('unlink')
				.onClick(() =>
					this.options.runCommand(
						'itc-unbind-linked-task',
						view,
						file,
					),
				),
		);
		this.options.openMenu(menu, evt);
	}
}
