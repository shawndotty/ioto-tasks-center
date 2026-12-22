/**
 * 非任务笔记编辑器右键菜单适配层（[[Plan-20261218-104521]] §3.3）。
 *
 * - 只读分类：`resolveEditorMenuTarget` 不写盘、不补 ID。
 * - 菜单构建时刻捕获选区文本并随回调传递，避免点击时选区丢失。
 * - 选区优先：有非空选区只追加选区两项；无选区沿用标题 / 区块菜单。
 */

import type { App, Editor, Menu, TFile } from 'obsidian';

import { t } from '../lang/helpter';
import {
	appendFileLinkMenuItems,
	type FileLinkCommandId,
} from './file-link-actions';
import {
	canBindLinkedTaskFile,
	extractActiveSelection,
} from './linked-task-actions';
import {
	appendNoteLinkMenuItems,
	resolveCursorNoteLinkKind,
	type NoteLinkCommandId,
} from './note-link-actions';

export type EditorMenuTarget = 'selection' | 'heading' | 'block';
export type LinkedTaskSelectionCommandId =
	| 'itc-create-task-from-linked-selection'
	| 'itc-insert-entry-template-from-linked-selection';

export interface LinkedTaskEditorMenuHandlers {
	onRunSelection: (
		commandId: LinkedTaskSelectionCommandId,
		selection: string,
	) => void;
	onRunNoteLink: (commandId: NoteLinkCommandId) => void;
}

export interface LinkedTaskEditorMenuContext {
	app: App;
	file: TFile;
	editor: Editor;
	tasksRootPath: string;
	handlers: LinkedTaskEditorMenuHandlers;
}

/** 编辑器右键目标分类：非可绑定文件 → null；非空选区优先；否则标题 / 区块。 */
export function resolveEditorMenuTarget(
	app: App,
	file: TFile,
	editor: Editor,
	tasksRootPath: string,
): EditorMenuTarget | null {
	if (!canBindLinkedTaskFile(file, tasksRootPath)) {
		return null;
	}
	if (extractActiveSelection(editor).length > 0) {
		return 'selection';
	}
	return resolveCursorNoteLinkKind(app, file, editor);
}

/** 向编辑器右键菜单追加选区两项：创建任务、使用条目模板。 */
export function appendSelectionMenuItems(
	menu: Menu,
	options: { onRun: (commandId: LinkedTaskSelectionCommandId) => void },
): void {
	menu.addItem((item) =>
		item
			.setTitle(t('linkedTask.menu.createTask'))
			.setIcon('list-plus')
			.onClick(() =>
				options.onRun('itc-create-task-from-linked-selection'),
			),
	);
	menu.addItem((item) =>
		item
			.setTitle(t('linkedTask.menu.useEntryTemplate'))
			.setIcon('file-text')
			.onClick(() =>
				options.onRun(
					'itc-insert-entry-template-from-linked-selection',
				),
			),
	);
}

export interface EditorFileLinkMenuOptions {
	file: TFile | null;
	tasksRootPath: string;
	onRun: (commandId: FileLinkCommandId) => void;
}

/** 编辑器右键文件链接两项：仅非任务 Markdown 笔记追加，复用文件浏览器菜单构建。 */
export function appendEditorFileLinkMenuItems(
	menu: Menu,
	options: EditorFileLinkMenuOptions,
): void {
	if (!canBindLinkedTaskFile(options.file, options.tasksRootPath)) {
		return;
	}
	appendFileLinkMenuItems(menu, { onRun: options.onRun });
}

/** 编辑器右键菜单统一编排：按目标类型追加选区项或标题 / 区块项。 */
export function appendLinkedTaskEditorMenuItems(
	menu: Menu,
	context: LinkedTaskEditorMenuContext,
): void {
	const { app, file, editor, tasksRootPath, handlers } = context;
	const target = resolveEditorMenuTarget(app, file, editor, tasksRootPath);
	if (target === null) {
		return;
	}
	if (target === 'selection') {
		const selection = editor.getSelection();
		appendSelectionMenuItems(menu, {
			onRun: (commandId) => handlers.onRunSelection(commandId, selection),
		});
		return;
	}
	appendNoteLinkMenuItems(menu, {
		kind: target,
		onRun: handlers.onRunNoteLink,
	});
}
