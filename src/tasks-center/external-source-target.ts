/**
 * 外部来源（文件链接 / 网页来源）→ 目标任务文件的共享解析
 * （[[Plan-20261230-093510]] S1）。
 *
 * - 激活任务笔记优先（合法活动文件，其次任务中心 / 优先级矩阵 openedTaskPath）；
 * - 否则按已打开任务视图 / 全部任务笔记选择器回退；
 * - 全程不读不写绑定属性，零副作用。
 *
 * 依赖方向：`file-link-actions` / `web-source-actions` → 本模块 →
 * `open-task-views` / `linked-task-actions` / `task-note-menu`。
 */

import { Notice, TFile, type App, type Workspace } from 'obsidian';

import { t } from '../lang/helpter';
import { pickTaskFile } from './linked-task-actions';
import {
	collectOpenTaskViewFiles,
	orderTaskCandidates,
	type OpenTaskLeafLike,
} from './open-task-views';
import { isTaskSwitchTargetFile } from './task-note-menu';

// 与 views/iotoTasksCenterView.ts、views/quadrant/constants.ts 的视图类型同值。
const TASKS_CENTER_VIEW_TYPE = 'IOTOTasksCenter';
const PRIORITY_QUADRANT_VIEW_TYPE = 'IOTOPriorityQuadrant';

interface ActiveLeafViewLike {
	getViewType?: () => string;
	openedTaskPath?: unknown;
}

interface ActiveLeafLike {
	view?: ActiveLeafViewLike | null;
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

export interface ExternalSourceTargetOptions {
	tasksRootPath: string;
	extraWorkspaces?: readonly Workspace[];
	/** 触发动作的来源叶，用于同标签组优先排序；缺省沿用 workspace.activeLeaf 口径 */
	sourceLeaf?: OpenTaskLeafLike | null;
	/** 源笔记路径：从打开视图中排除自身（文件链接来源传；网页来源不传） */
	sourcePath?: string;
}

/** 解析写入目标：激活任务笔记优先，否则按打开任务视图 / 选择器回退（不绑定）。 */
export async function resolveExternalSourceTargetFile(
	app: App,
	options: ExternalSourceTargetOptions,
): Promise<TFile | null> {
	const active = resolveActiveTaskNoteFile(app, options.tasksRootPath);
	if (active) {
		return active;
	}

	const openFiles = collectOpenTaskViewFiles(app, {
		tasksRootPath: options.tasksRootPath,
		sourcePath: options.sourcePath,
		extraWorkspaces: options.extraWorkspaces,
		activeLeaf: options.sourceLeaf ?? undefined,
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
