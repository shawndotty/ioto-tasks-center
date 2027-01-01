/**
 * 剪贴板 → 非任务视图外部来源动作编排（[[Plan-20270101-173457]] S1）。
 *
 * - 只负责「读剪贴板 → 规范化 → 解析目标 → 写前落盘 → 调共享内核」；
 * - 不导入 `views/`（仅 `import type` 读结果联合），读取器由调用方注入，单测可替换；
 * - 成功 / 失败提示全部沿用共享内核与目标解析器的既有文案，不新增 locale key。
 */

import { Notice, type App, type Workspace, type WorkspaceLeaf } from 'obsidian';

import { t } from '../lang/helpter';
import type { ClipboardReadResult } from '../views/ioto-task/clipboard-read';
import {
	isClipboardTextEmpty,
	normalizeClipboardText,
} from './clipboard-task';
import { resolveExternalSourceTargetFile } from './external-source-target';
import {
	runCreateTaskFromLinkedText,
	runInsertEntryTemplateFromLinkedText,
} from './linked-task-actions';
import type { EntryTemplateConfig } from './task-entry-template';

export type ClipboardSourceCommandId =
	| 'itc-create-task-from-clipboard'
	| 'itc-insert-entry-template-from-clipboard';

export interface ClipboardSourceActionContext {
	app: App;
	tasksRootPath: string;
	entryTemplateConfig: EntryTemplateConfig;
	extraWorkspaces?: readonly Workspace[];
	sourceLeaf?: WorkspaceLeaf | null;
	readClipboard: () => Promise<ClipboardReadResult>;
}

// 与 views/iotoTaskView.ts 的视图类型同值；不导入视图类（依赖方向约定）。
const OPEN_TASK_VIEW_TYPE = 'IOTOTask';

interface TaskViewLeafLike {
	view?: {
		getViewType?: () => string;
		file?: { path?: string } | null;
		flushInlineEdits?: () => Promise<void>;
	} | null;
}

interface TaskViewWorkspaceLike {
	iterateAllLeaves(callback: (leaf: unknown) => unknown): void;
}

/**
 * 写前同步：提交并退出目标文件上已打开任务视图的内联编辑态（S3）。
 * 无编辑态时 `flushInlineEdits` 幂等短路；按视图去重后依次执行。
 */
async function flushOpenTaskViewsForFile(
	app: App,
	targetFile: { path: string },
	extraWorkspaces?: readonly Workspace[],
): Promise<void> {
	const workspaces: readonly TaskViewWorkspaceLike[] = [
		app.workspace,
		...(extraWorkspaces ?? []),
	];
	const views = new Set<{ flushInlineEdits: () => Promise<void> }>();
	for (const workspace of workspaces) {
		workspace.iterateAllLeaves((leaf) => {
			const candidate = leaf as TaskViewLeafLike;
			const view = candidate?.view;
			if (!view) {
				return;
			}
			if (view.getViewType?.() !== OPEN_TASK_VIEW_TYPE) {
				return;
			}
			if (view.file?.path !== targetFile.path) {
				return;
			}
			if (typeof view.flushInlineEdits !== 'function') {
				return;
			}
			views.add(
				view as { flushInlineEdits: () => Promise<void> },
			);
		});
	}
	for (const view of views) {
		await view.flushInlineEdits();
	}
}

/** 执行非任务视图路径的剪贴板命令：读取 → 解析目标 → 写前同步 → 共享内核写入。 */
export async function runClipboardExternalAction(
	commandId: ClipboardSourceCommandId,
	context: ClipboardSourceActionContext,
): Promise<void> {
	// 第一时间读取：保留桌面同步读取与 navigator.clipboard 的用户手势窗口
	const result = await context.readClipboard();
	if (result.status === 'unavailable') {
		new Notice(t('notice.taskViewClipboard.unavailable'));
		return;
	}
	if (result.status === 'empty' || isClipboardTextEmpty(result.text)) {
		new Notice(t('notice.taskViewClipboard.empty'));
		return;
	}
	// 共享内核只 trim 不折叠换行，这里先规范化以对齐视图路径口径
	const text = normalizeClipboardText(result.text);

	const targetFile = await resolveExternalSourceTargetFile(context.app, {
		tasksRootPath: context.tasksRootPath,
		extraWorkspaces: context.extraWorkspaces,
		sourceLeaf: context.sourceLeaf,
	});
	if (!targetFile) {
		return;
	}

	const beforeWrite = async () => {
		await flushOpenTaskViewsForFile(
			context.app,
			targetFile,
			context.extraWorkspaces,
		);
	};

	if (commandId === 'itc-create-task-from-clipboard') {
		await runCreateTaskFromLinkedText(context.app, targetFile, text, {
			beforeWrite,
			extraWorkspaces: context.extraWorkspaces,
		});
		return;
	}
	await runInsertEntryTemplateFromLinkedText(
		context.app,
		targetFile,
		text,
		context.entryTemplateConfig,
		{ beforeWrite, extraWorkspaces: context.extraWorkspaces },
	);
}
