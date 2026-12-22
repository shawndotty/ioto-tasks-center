/**
 * 文件浏览器文件右键 / 笔记视图标题栏 `⋯` → 基于文件链接创建任务 / 使用条目模板
 * （[[Plan-20261218-143811]] §4.2、[[Plan-20261222-094639]] §3.1）。
 *
 * - 来源放行 `file-explorer-context-menu` 与 `more-options`，且目标为 `TFile`
 *   （文件夹交给独立子任务）。
 * - 目标解析为「激活任务笔记 → 任务中心 / 优先级矩阵 openedTaskPath → 单打开任务视图 /
 *   选择器」，全程不读不写绑定属性，零副作用。
 * - 文本内核复用 `linked-task-actions.ts` 的共享实现，不新增平行逻辑。
 */

import {
	Notice,
	TFile,
	type App,
	type Menu,
	type TAbstractFile,
	type Workspace,
} from 'obsidian';

import { t } from '../lang/helpter';
import {
	runCreateTaskFromLinkedText,
	runInsertEntryTemplateFromLinkedText,
	pickTaskFile,
} from './linked-task-actions';
import { buildFileWikilink } from './note-link-target';
import {
	collectOpenTaskViewFiles,
	orderTaskCandidates,
} from './open-task-views';
import type { EntryTemplateConfig } from './task-entry-template';
import { isTaskSwitchTargetFile } from './task-note-menu';

export const FILE_EXPLORER_MENU_SOURCE = 'file-explorer-context-menu';
/** 笔记视图标题栏 `⋯`（更多选项）触发的 file-menu 来源。 */
export const NOTE_VIEW_MORE_OPTIONS_SOURCE = 'more-options';
/** 当前放行来源：文件浏览器右键 + 笔记视图标题栏 `⋯`。 */
export const FILE_LINK_MENU_SOURCES: ReadonlySet<string> = new Set([
	FILE_EXPLORER_MENU_SOURCE,
	NOTE_VIEW_MORE_OPTIONS_SOURCE,
]);

// 与 views/iotoTasksCenterView.ts、views/quadrant/constants.ts 的视图类型同值。
const TASKS_CENTER_VIEW_TYPE = 'IOTOTasksCenter';
const PRIORITY_QUADRANT_VIEW_TYPE = 'IOTOPriorityQuadrant';

export type FileLinkCommandId =
	| 'itc-create-task-from-file-link'
	| 'itc-insert-entry-template-from-file-link';

export type FileLinkOutput = 'create-task' | 'insert-entry-template';

export interface FileLinkCommandContext {
	app: App;
	sourceFile: TFile;
	tasksRootPath: string;
	entryTemplateConfig: EntryTemplateConfig;
	extraWorkspaces?: readonly Workspace[];
}

interface ActiveLeafViewLike {
	getViewType?: () => string;
	openedTaskPath?: unknown;
}

interface ActiveLeafLike {
	view?: ActiveLeafViewLike | null;
}

/** 菜单来源门控：文件浏览器右键 / 长按或笔记视图标题栏 `⋯` 的文件返回该文件。 */
export function resolveFileLinkMenuFile(
	file: TAbstractFile,
	source: string,
): TFile | null {
	if (!(file instanceof TFile)) {
		return null;
	}
	if (!FILE_LINK_MENU_SOURCES.has(source)) {
		return null;
	}
	return file;
}

/** 向文件链接菜单追加两项：先创建任务、后使用条目模板。 */
export function appendFileLinkMenuItems(
	menu: Menu,
	options: { onRun: (commandId: FileLinkCommandId) => void },
): void {
	menu.addItem((item) =>
		item
			.setTitle(t('fileLink.menu.createTask'))
			.setIcon('list-plus')
			.onClick(() => options.onRun('itc-create-task-from-file-link')),
	);
	menu.addItem((item) =>
		item
			.setTitle(t('fileLink.menu.useEntryTemplate'))
			.setIcon('file-text')
			.onClick(() =>
				options.onRun('itc-insert-entry-template-from-file-link'),
			),
	);
}

function resolveOpenedTaskFile(
	app: App,
	leaf: ActiveLeafLike | null | undefined,
	tasksRootPath: string,
): TFile | null {
	const view = leaf?.view;
	const viewType = view?.getViewType?.();
	if (
		viewType !== TASKS_CENTER_VIEW_TYPE &&
		viewType !== PRIORITY_QUADRANT_VIEW_TYPE
	) {
		return null;
	}
	const path = view?.openedTaskPath;
	if (typeof path !== 'string' || path.length === 0) {
		return null;
	}
	const file = app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) {
		return null;
	}
	return isTaskSwitchTargetFile(file, tasksRootPath) ? file : null;
}

/** 解析当前激活的任务笔记：合法活动文件优先，其次任务中心 / 矩阵当前打开的任务。 */
export function resolveActiveTaskNoteFile(
	app: App,
	tasksRootPath: string,
): TFile | null {
	const activeFile = app.workspace.getActiveFile();
	if (activeFile && isTaskSwitchTargetFile(activeFile, tasksRootPath)) {
		return activeFile;
	}
	// activeLeaf 只用于读取当前激活叶的视图类型与 openedTaskPath，公开 API 不暴露该状态。
	const leaf =
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		(app.workspace.activeLeaf as unknown as ActiveLeafLike | null | undefined) ??
		null;
	return resolveOpenedTaskFile(app, leaf, tasksRootPath);
}

/** 解析写入目标：激活任务笔记优先，否则按打开任务视图 / 选择器回退（不绑定）。 */
export async function resolveFileLinkTargetFile(
	app: App,
	sourceFile: TFile,
	options: {
		tasksRootPath: string;
		extraWorkspaces?: readonly Workspace[];
	},
): Promise<TFile | null> {
	const active = resolveActiveTaskNoteFile(app, options.tasksRootPath);
	if (active) {
		return active;
	}

	const openFiles = collectOpenTaskViewFiles(app, {
		tasksRootPath: options.tasksRootPath,
		sourcePath: sourceFile.path,
		extraWorkspaces: options.extraWorkspaces,
	});
	if (openFiles.length === 1) {
		return openFiles[0] ?? null;
	}

	const candidates = app.vault
		.getMarkdownFiles()
		.filter((file) =>
			isTaskSwitchTargetFile(file, options.tasksRootPath),
		);
	if (candidates.length === 0) {
		new Notice(t('notice.linkedTask.noTaskFile'));
		return null;
	}

	if (openFiles.length >= 2) {
		const openPaths = new Set(openFiles.map((file) => file.path));
		const ordered = orderTaskCandidates(
			candidates,
			openFiles.map((file) => file.path),
		);
		return pickTaskFile(app, ordered, { openPaths });
	}
	return pickTaskFile(app, candidates);
}

/** 执行文件链接动作：解析目标 → 自引用守卫 → 普通链接文本 → 共享文本内核。 */
export async function runFileLinkAction(
	output: FileLinkOutput,
	context: FileLinkCommandContext,
): Promise<void> {
	const { app, sourceFile, tasksRootPath, entryTemplateConfig } = context;
	const targetFile = await resolveFileLinkTargetFile(app, sourceFile, {
		tasksRootPath,
		extraWorkspaces: context.extraWorkspaces,
	});
	if (!targetFile) {
		return;
	}
	if (targetFile.path === sourceFile.path) {
		new Notice(t('notice.linkedTask.fileLinkSelfTarget'));
		return;
	}

	const linktext = app.metadataCache.fileToLinktext(
		sourceFile,
		targetFile.path,
		true,
	);
	const link = buildFileWikilink(linktext);
	if (output === 'create-task') {
		await runCreateTaskFromLinkedText(app, targetFile, link);
		return;
	}
	await runInsertEntryTemplateFromLinkedText(
		app,
		targetFile,
		link,
		entryTemplateConfig,
	);
}

/** 命令统一入口：把 2 条文件链接命令 ID 映射到对应输出。 */
export async function executeFileLinkCommand(
	commandId: FileLinkCommandId,
	context: FileLinkCommandContext,
): Promise<void> {
	switch (commandId) {
		case 'itc-create-task-from-file-link':
			await runFileLinkAction('create-task', context);
			return;
		case 'itc-insert-entry-template-from-file-link':
			await runFileLinkAction('insert-entry-template', context);
			return;
	}
}
