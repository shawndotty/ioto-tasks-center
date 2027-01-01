/**
 * 只读收集当前打开的任务视图（[[Plan-20261218-112024]] §4.1）。
 *
 * - 扫描主工作区与 popout 等附加工作区，识别 `IOTOTask` 叶（含延迟视图回退）；
 * - 过滤失效 / 非任务目标 / `_project.md` / 源笔记自身，按路径去重；
 * - 排序口径：与源笔记同标签组 → 主工作区其余 → popout。
 *
 * 不导入视图类或视图常量，避免 `tasks-center → views` 的值级反向依赖。
 */

import { TFile, type App } from 'obsidian';

import { isTaskSwitchTargetFile } from './task-note-menu';

// 与 `views/ioto-task/item-control-bridge.ts`、`views/iotoTaskView.ts` 的视图类型同值。
const OPEN_TASK_VIEW_TYPE = 'IOTOTask';

export interface OpenTaskLeafLike {
	view?: {
		getViewType?: () => string;
		file?: { path?: string } | null;
	} | null;
	getViewState?: () => { type?: string; state?: Record<string, unknown> } | undefined;
	parent?: unknown;
}

export interface OpenTaskWorkspaceLike {
	iterateAllLeaves(callback: (leaf: unknown) => unknown): void;
}

export interface OpenTaskViewCollectOptions {
	tasksRootPath: string;
	/** 源笔记路径，从候选中排除自身。 */
	sourcePath?: string;
	/** popout 等主工作区之外的工作区。 */
	extraWorkspaces?: readonly OpenTaskWorkspaceLike[];
	/** 触发动作的源笔记活动叶；缺省读取 app.workspace.activeLeaf。 */
	activeLeaf?: OpenTaskLeafLike | null;
}

function readOpenTaskViewPath(leaf: OpenTaskLeafLike): string | null {
	const viewType = leaf.view?.getViewType?.();
	const state = leaf.getViewState?.();
	const isTaskView =
		viewType === OPEN_TASK_VIEW_TYPE || state?.type === OPEN_TASK_VIEW_TYPE;
	if (!isTaskView) {
		return null;
	}

	const viewPath = leaf.view?.file?.path;
	if (typeof viewPath === 'string' && viewPath.length > 0) {
		return viewPath;
	}
	const stateFile = state?.state?.file;
	if (typeof stateFile === 'string' && stateFile.length > 0) {
		return stateFile;
	}
	return null;
}

/** 按优先级收集、校验、去重后的打开任务文件。 */
export function collectOpenTaskViewFiles(
	app: App,
	options: OpenTaskViewCollectOptions,
): TFile[] {
	const activeLeaf: OpenTaskLeafLike | null =
		options.activeLeaf ??
		// activeLeaf 只用于读取源笔记所在的标签组，公开替代 API 不暴露标签组归属。
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		app.workspace.activeLeaf ??
		null;
	const sameGroup: string[] = [];
	const mainOthers: string[] = [];
	const popout: string[] = [];

	app.workspace.iterateAllLeaves((leaf) => {
		const path = readOpenTaskViewPath(leaf);
		if (path === null) {
			return;
		}
		const leafParent = leaf.parent;
		const isSameGroup =
			leafParent != null &&
			activeLeaf?.parent != null &&
			leafParent === activeLeaf.parent;
		if (isSameGroup) {
			sameGroup.push(path);
		} else {
			mainOthers.push(path);
		}
	});

	for (const workspace of options.extraWorkspaces ?? []) {
		workspace.iterateAllLeaves((leaf) => {
			const path = readOpenTaskViewPath(leaf as OpenTaskLeafLike);
			if (path !== null) {
				popout.push(path);
			}
		});
	}

	const result: TFile[] = [];
	const seen = new Set<string>();
	for (const path of [...sameGroup, ...mainOthers, ...popout]) {
		if (seen.has(path)) {
			continue;
		}
		seen.add(path);
		if (options.sourcePath !== undefined && path === options.sourcePath) {
			continue;
		}
		const abstractFile = app.vault.getAbstractFileByPath(path);
		if (!(abstractFile instanceof TFile)) {
			continue;
		}
		if (!isTaskSwitchTargetFile(abstractFile, options.tasksRootPath)) {
			continue;
		}
		if (
			options.sourcePath !== undefined &&
			abstractFile.path === options.sourcePath
		) {
			continue;
		}
		result.push(abstractFile);
	}
	return result;
}

export interface OpenTaskViewLike {
	getViewType?: () => string;
	file?: { path?: string } | null;
	data?: string;
	sectionZoomLine?: number | null;
	setExternalSectionZoomPreserve?: (
		target: { path: string; expectedData: string } | null,
	) => void;
	/** 外部写盘后选中新任务的一次性标记（[[Research-20270101-224118]] 方案 A）。 */
	setExternalTaskSelection?: (
		target: { path: string; expectedData: string; line: number } | null,
	) => void;
}

/** 收集当前打开在 `targetPath` 上的活 `IOTOTask` 视图实例（主工作区 + popout，按实例去重）。 */
export function collectOpenTaskViewsForFile(
	app: App,
	targetPath: string,
	extraWorkspaces?: readonly OpenTaskWorkspaceLike[],
): OpenTaskViewLike[] {
	const views = new Set<OpenTaskViewLike>();
	const visit = (leaf: unknown): void => {
		const taskLeaf = leaf as OpenTaskLeafLike;
		if (readOpenTaskViewPath(taskLeaf) !== targetPath) {
			return;
		}
		const view = taskLeaf.view;
		// 延迟视图 / 占位叶没有活实例可标记，直接跳过；以活的 getViewType 为准。
		if (!view || typeof view.getViewType !== 'function') {
			return;
		}
		if (view.getViewType() !== OPEN_TASK_VIEW_TYPE) {
			return;
		}
		views.add(view);
	};
	app.workspace.iterateAllLeaves(visit);
	for (const workspace of extraWorkspaces ?? []) {
		workspace.iterateAllLeaves(visit);
	}
	return [...views];
}

/** 稳定分区：打开项在前（按给定顺序），其余保持原顺序；按路径去重；忽略不在候选中的路径。 */
export function orderTaskCandidates(
	files: readonly TFile[],
	prioritizedPaths: readonly string[],
): TFile[] {
	const byPath = new Map<string, TFile>();
	for (const file of files) {
		if (!byPath.has(file.path)) {
			byPath.set(file.path, file);
		}
	}

	const ordered: TFile[] = [];
	const emitted = new Set<string>();
	for (const path of prioritizedPaths) {
		if (emitted.has(path)) {
			continue;
		}
		const file = byPath.get(path);
		if (!file) {
			continue;
		}
		emitted.add(path);
		ordered.push(file);
	}
	for (const file of files) {
		if (emitted.has(file.path)) {
			continue;
		}
		emitted.add(file.path);
		ordered.push(file);
	}
	return ordered;
}
