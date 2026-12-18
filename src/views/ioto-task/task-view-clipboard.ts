/**
 * 剪贴板 → 当前任务视图操作的编排层（[[Plan-20261218-092854]] §4.3）。
 *
 * - 能力分层：只接收规范化后的剪贴板文本，不关心文本来源；读取器可注入便于单测。
 * - 全程走视图链路（`appendTaskBlock` / `insertRenderedEntryTemplate`），不直接写盘。
 * - 条目模板插入显式无锚点（`anchorLine = null`），不落到选中卡 / 编辑行之后。
 */

import { Notice } from 'obsidian';

import { t } from '../../lang/helpter';
import {
	buildTaskLineFromClipboardText,
	isClipboardTextEmpty,
	normalizeClipboardText,
} from '../../tasks-center/clipboard-task';
import {
	collectLinkedEntryTemplates,
	resolveLinkedTemplateValues,
} from '../../tasks-center/linked-task-template';
import { renderEntryTemplate } from '../../tasks-center/task-entry-template';
import {
	EntryTemplateSelectModal,
	EntryTemplateVariablesModal,
} from '../../ui/entryTemplateModals';
import {
	readClipboardText,
	type ClipboardReadResult,
} from './clipboard-read';
import { dispatchEntryTemplateCommands } from './task-entry-template-commands';
import type { TaskViewHost } from './task-view-host';
import {
	appendTaskBlock,
	canAddTask,
	canInsertEntryTemplate,
	insertRenderedEntryTemplate,
	resolveCurrentProjectNames,
	resolveCurrentSubject,
} from './task-view-task-commands';

export interface ClipboardOperationOptions {
	readClipboard?: () => Promise<ClipboardReadResult>;
}

async function readUsableClipboardText(
	readClipboard: () => Promise<ClipboardReadResult>,
): Promise<string | null> {
	const result = await readClipboard();
	if (result.status === 'unavailable') {
		new Notice(t('notice.taskViewClipboard.unavailable'));
		return null;
	}
	if (result.status === 'empty' || isClipboardTextEmpty(result.text)) {
		new Notice(t('notice.taskViewClipboard.empty'));
		return null;
	}
	return normalizeClipboardText(result.text);
}

/** 基于剪贴板文本，在当前任务视图创建一条顶层任务。 */
export async function createTaskFromClipboard(
	view: TaskViewHost,
	options?: ClipboardOperationOptions,
): Promise<void> {
	if (!canAddTask(view)) {
		return;
	}
	const readClipboard = options?.readClipboard ?? readClipboardText;
	const result = await readClipboard();
	if (result.status === 'unavailable') {
		new Notice(t('notice.taskViewClipboard.unavailable'));
		return;
	}
	if (result.status === 'empty' || isClipboardTextEmpty(result.text)) {
		new Notice(t('notice.taskViewClipboard.empty'));
		return;
	}
	await appendTaskBlock(view, (referenceLine) => [
		buildTaskLineFromClipboardText(referenceLine, result.text),
	]);
}

/** 基于剪贴板文本，在当前任务视图应用条目模板。 */
export async function insertEntryTemplateFromClipboard(
	view: TaskViewHost,
	options?: ClipboardOperationOptions,
): Promise<void> {
	if (!canInsertEntryTemplate(view)) {
		return;
	}
	const readClipboard = options?.readClipboard ?? readClipboardText;

	// 命令执行后第一时间读取，避免用户手势窗口过期
	const normalizedText = await readUsableClipboardText(readClipboard);
	if (normalizedText === null) {
		return;
	}

	await view.commitEdit();

	const config = view.entryTemplateProvider();
	if (!config.enabled || config.templates.length === 0) {
		new Notice(t('notice.entryTemplate.notConfigured'));
		return;
	}

	const currentProject = resolveCurrentProjectNames(view)[0] ?? '';
	const currentSubject = resolveCurrentSubject(view);

	const candidates = collectLinkedEntryTemplates(config, currentProject);
	if (candidates.length === 0) {
		new Notice(t('notice.taskViewClipboard.noEntryTemplate'));
		return;
	}

	let candidate = candidates[0];
	if (!candidate) {
		return;
	}
	if (candidates.length > 1) {
		const selected = await new EntryTemplateSelectModal(
			view.app,
			candidates.map((item) => item.template),
			currentProject,
		).openAndGetValue();
		if (!selected) {
			return;
		}
		const matched = candidates.find(
			(item) => item.template.id === selected.id,
		);
		if (!matched) {
			return;
		}
		candidate = matched;
	}

	const resolution = resolveLinkedTemplateValues(
		candidate,
		normalizedText,
	);
	let values: Record<string, string>;
	if (resolution.mode === 'auto') {
		values = resolution.values;
	} else {
		const collected = await new EntryTemplateVariablesModal(
			view.app,
			resolution.variables,
		).openAndGetValue();
		if (!collected) {
			return;
		}
		values = collected;
	}

	const rendered = renderEntryTemplate(candidate.cleanedContent, values, {
		now: new Date(),
		project: currentProject,
		subject: currentSubject,
	});

	const inserted = await insertRenderedEntryTemplate(
		view,
		null,
		'',
		rendered,
	);
	if (inserted) {
		await dispatchEntryTemplateCommands(
			view,
			candidate.template.name,
			candidate.commands,
		);
	}
}
