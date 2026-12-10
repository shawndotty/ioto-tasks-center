/**
 * 「折叠 / 展开全部子任务」按钮的状态判据与写入，纯函数、零 obsidian import，
 * 便于单测直导。键口径为父任务 `task.path`，与视图的 `collapsedSubtaskParents`
 * 以及 `buildDirectChildTasksByParentPath` 的 Map keys 一致。
 *
 * 与单文件 IOTOTask 视图的 `toggleAllSubtaskFolds()` 无任何关系：后者用 fold key +
 * localStorage 持久化，本模块只操作传入的 Set（内存、切项目即清）。
 */

export interface AllSubtaskFoldState {
	canFold: boolean;
	allCollapsed: boolean;
}

export function getAllSubtaskFoldState(
	parentPaths: readonly string[],
	collapsed: ReadonlySet<string>,
): AllSubtaskFoldState {
	const canFold = parentPaths.length > 0;
	return {
		canFold,
		// 空数组不得判为「全折叠」，否则空状态下按钮会显示「展开」。
		allCollapsed: canFold && parentPaths.every((k) => collapsed.has(k)),
	};
}

/**
 * 折叠 = 逐 key add；展开 = 仅清空传入集合（含被过滤隐藏的父任务，属预期语义）。
 * 绝不动 `collapsedTaskGroups` / `collapsedProjectGroups`；render 由调用方统一做一次。
 */
export function applyAllSubtaskFold(
	parentPaths: readonly string[],
	collapsed: Set<string>,
): void {
	const state = getAllSubtaskFoldState(parentPaths, collapsed);
	if (!state.canFold) {
		return;
	}
	if (state.allCollapsed) {
		collapsed.clear();
		return;
	}
	for (const path of parentPaths) {
		collapsed.add(path);
	}
}
