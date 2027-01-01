/**
 * 外部写盘前给打开的任务视图打「写后选中新任务」一次性标记
 * （[[Research-20270101-224118]] 方案 A）。
 *
 * - 只覆盖经过 `insertTaskLinesIntoFile` 的外部来源写入（选区 / 标题 / 区块 /
 *   文件链接 / 网页 / PDF / 外部剪贴板及其条目模板）；
 * - 行号直接取写盘内核的权威 `plan.newStartLine`，不靠视图 diff 猜；
 * - 不导入 `views/`（鸭子类型调用视图公开方法）。
 */
import type { App } from 'obsidian';

import {
	collectOpenTaskViewsForFile,
	type OpenTaskWorkspaceLike,
} from './open-task-views';
import type { TaskInsertionPlan } from './task-insertion';

export interface ArmExternalTaskSelectionOptions {
	path: string;
	/** 写盘前磁盘上的内容（校验视图 `data` 与落点计算基准一致）。 */
	preWriteContent: string;
	/** 写盘后的新内容（`setViewData` 侧的一次性匹配凭据）。 */
	nextContent: string;
	plan: TaskInsertionPlan;
	extraWorkspaces?: readonly OpenTaskWorkspaceLike[];
}

export function armOpenTaskViewsForExternalTaskSelection(
	app: App,
	options: ArmExternalTaskSelectionOptions,
): void {
	for (const view of collectOpenTaskViewsForFile(
		app,
		options.path,
		options.extraWorkspaces,
	)) {
		const setter = view.setExternalTaskSelection;
		if (typeof setter !== 'function') {
			continue;
		}
		const viewData = typeof view.data === 'string' ? view.data : '';
		// 视图内容与写盘基准不一致（落后 / 领先）时行号不可比较，保守清标记。
		const matches = viewData === options.preWriteContent;
		setter.call(
			view,
			matches
				? {
						path: options.path,
						expectedData: options.nextContent,
						line: options.plan.newStartLine,
					}
				: null,
		);
	}
}
