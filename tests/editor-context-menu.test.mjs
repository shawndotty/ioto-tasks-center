import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 编辑器右键菜单适配层单测（[[Plan-20261218-104521]] §六）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile, Menu } = await jiti.import('./stubs/obsidian.mjs');
const { t } = await jiti.import('../src/lang/helpter.ts');
const {
	appendLinkedTaskEditorMenuItems,
	appendSelectionMenuItems,
	resolveEditorMenuTarget,
} = await jiti.import('../src/tasks-center/editor-context-menu.ts');

function pos(line, endLine = line) {
	return {
		start: { line, ch: 0 },
		end: { line: endLine, ch: 0 },
	};
}

function heading(text, line) {
	return { heading: text, level: 2, position: pos(line) };
}

function section(type, start, end = start) {
	return { type, position: pos(start, end) };
}

function makeEditor(options = {}) {
	const state = {
		lines: [...(options.lines ?? ['## 标题', '', '段落'])],
		cursor: { line: options.cursorLine ?? 0, ch: 0 },
		selection: options.selection ?? '',
		replaceCalls: [],
	};
	return {
		state,
		getCursor: () => state.cursor,
		getLine: (line) => state.lines[line] ?? '',
		lineCount: () => state.lines.length,
		getSelection: () => state.selection,
		replaceRange(...args) {
			state.replaceCalls.push(args);
		},
	};
}

function makeApp(cache = {}) {
	const calls = {
		processFrontMatter: [],
		vaultProcess: [],
	};
	const app = {
		vault: {
			process: async (...args) => {
				calls.vaultProcess.push(args);
			},
		},
		metadataCache: {
			getFileCache: () => cache,
		},
		fileManager: {
			processFrontMatter: async (...args) => {
				calls.processFrontMatter.push(args);
			},
		},
	};
	return { app, calls };
}

const headingCache = {
	headings: [heading('标题', 0)],
	sections: [section('heading', 0), section('paragraph', 2)],
	blocks: {},
};

test('resolveEditorMenuTarget：非空选区优先于标题 / 区块', () => {
	const { app } = makeApp(headingCache);
	const file = new TFile('1-输入/源笔记.md');
	const editor = makeEditor({
		lines: ['## 标题', '', '段落'],
		cursorLine: 0,
		selection: '选中文本',
	});
	assert.equal(
		resolveEditorMenuTarget(app, file, editor, '3-任务'),
		'selection',
	);
	editor.state.cursor = { line: 2, ch: 0 };
	assert.equal(
		resolveEditorMenuTarget(app, file, editor, '3-任务'),
		'selection',
	);
});

test('resolveEditorMenuTarget：纯空白选区回落到标题 / 区块分类', () => {
	const { app } = makeApp(headingCache);
	const file = new TFile('1-输入/源笔记.md');
	const editor = makeEditor({
		lines: ['## 标题', '', '段落'],
		cursorLine: 0,
		selection: '  \n  ',
	});
	assert.equal(
		resolveEditorMenuTarget(app, file, editor, '3-任务'),
		'heading',
	);
	editor.state.selection = '';
	editor.state.cursor = { line: 2, ch: 0 };
	assert.equal(
		resolveEditorMenuTarget(app, file, editor, '3-任务'),
		'block',
	);
});

test('resolveEditorMenuTarget：无选区 + 空行 / 任务笔记 / 非 md 返回 null', () => {
	const { app } = makeApp(headingCache);
	const source = new TFile('1-输入/源笔记.md');
	const editor = makeEditor({
		lines: ['## 标题', ''],
		cursorLine: 1,
		selection: '',
	});
	assert.equal(
		resolveEditorMenuTarget(app, source, editor, '3-任务'),
		null,
	);
	assert.equal(
		resolveEditorMenuTarget(
			app,
			new TFile('3-任务/项目A/任务-甲.md'),
			makeEditor({ selection: '选中文本' }),
			'3-任务',
		),
		null,
	);
	assert.equal(
		resolveEditorMenuTarget(
			app,
			new TFile('1-输入/图片.png'),
			makeEditor({ selection: '选中文本' }),
			'3-任务',
		),
		null,
	);
});

test('appendSelectionMenuItems：顺序、文案、图标与命令 ID', () => {
	const menu = new Menu();
	const ids = [];
	appendSelectionMenuItems(menu, {
		onRun: (commandId) => ids.push(commandId),
	});
	assert.equal(menu.items.length, 2);
	assert.equal(menu.items[0].title, t('linkedTask.menu.createTask'));
	assert.equal(menu.items[1].title, t('linkedTask.menu.useEntryTemplate'));
	assert.ok(menu.items[0].title.length > 0);
	assert.ok(menu.items[1].title.length > 0);
	assert.equal(menu.items[0].icon, 'list-plus');
	assert.equal(menu.items[1].icon, 'file-text');
	menu.items[0].click();
	menu.items[1].click();
	assert.deepEqual(ids, [
		'itc-create-task-from-linked-selection',
		'itc-insert-entry-template-from-linked-selection',
	]);
});

test('appendLinkedTaskEditorMenuItems：选区场景只追加选区两项（选区优先）', () => {
	const { app } = makeApp(headingCache);
	const menu = new Menu();
	const selections = [];
	const noteLinkIds = [];
	appendLinkedTaskEditorMenuItems(menu, {
		app,
		file: new TFile('1-输入/源笔记.md'),
		editor: makeEditor({
			lines: ['## 标题', '', '段落'],
			cursorLine: 0,
			selection: '选中文本',
		}),
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: (commandId, selection) =>
				selections.push([commandId, selection]),
			onRunNoteLink: (commandId) => noteLinkIds.push(commandId),
		},
	});
	assert.equal(menu.items.length, 2);
	assert.equal(menu.items[0].title, t('linkedTask.menu.createTask'));
	assert.equal(menu.items[1].title, t('linkedTask.menu.useEntryTemplate'));
	menu.items[0].click();
	menu.items[1].click();
	assert.deepEqual(selections, [
		['itc-create-task-from-linked-selection', '选中文本'],
		['itc-insert-entry-template-from-linked-selection', '选中文本'],
	]);
	assert.deepEqual(noteLinkIds, []);
});

test('appendLinkedTaskEditorMenuItems：无选区保持标题 / 区块两项与命令 ID', () => {
	const { app } = makeApp(headingCache);
	const menu = new Menu();
	const noteLinkIds = [];
	const selections = [];
	appendLinkedTaskEditorMenuItems(menu, {
		app,
		file: new TFile('1-输入/源笔记.md'),
		editor: makeEditor({
			lines: ['## 标题', '', '段落'],
			cursorLine: 0,
			selection: '',
		}),
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: (...args) => selections.push(args),
			onRunNoteLink: (commandId) => noteLinkIds.push(commandId),
		},
	});
	assert.equal(menu.items.length, 2);
	menu.items[0].click();
	menu.items[1].click();
	assert.deepEqual(noteLinkIds, [
		'itc-create-task-from-heading-link',
		'itc-insert-entry-template-from-heading-link',
	]);
	assert.deepEqual(selections, []);

	const blockMenu = new Menu();
	const blockIds = [];
	appendLinkedTaskEditorMenuItems(blockMenu, {
		app,
		file: new TFile('1-输入/源笔记.md'),
		editor: makeEditor({
			lines: ['## 标题', '', '段落'],
			cursorLine: 2,
			selection: '',
		}),
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: (...args) => selections.push(args),
			onRunNoteLink: (commandId) => blockIds.push(commandId),
		},
	});
	assert.equal(blockMenu.items.length, 2);
	blockMenu.items[0].click();
	blockMenu.items[1].click();
	assert.deepEqual(blockIds, [
		'itc-create-task-from-block-link',
		'itc-insert-entry-template-from-block-link',
	]);
});

test('appendLinkedTaskEditorMenuItems：点击携带构建时刻捕获的选区文本', () => {
	const { app } = makeApp(headingCache);
	const editor = makeEditor({
		lines: ['## 标题', '', '段落'],
		cursorLine: 0,
		selection: '  选中   文本  ',
	});
	const menu = new Menu();
	const selections = [];
	appendLinkedTaskEditorMenuItems(menu, {
		app,
		file: new TFile('1-输入/源笔记.md'),
		editor,
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: (commandId, selection) =>
				selections.push([commandId, selection]),
			onRunNoteLink: () => {},
		},
	});
	editor.state.selection = '';
	menu.items[0].click();
	menu.items[1].click();
	assert.deepEqual(selections, [
		['itc-create-task-from-linked-selection', '  选中   文本  '],
		['itc-insert-entry-template-from-linked-selection', '  选中   文本  '],
	]);
});

test('appendLinkedTaskEditorMenuItems：任务笔记 / 空行不追加任何项', () => {
	const { app } = makeApp(headingCache);
	const taskMenu = new Menu();
	appendLinkedTaskEditorMenuItems(taskMenu, {
		app,
		file: new TFile('3-任务/项目A/任务-甲.md'),
		editor: makeEditor({ selection: '选中文本' }),
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: () => {},
			onRunNoteLink: () => {},
		},
	});
	assert.equal(taskMenu.items.length, 0);

	const emptyLineMenu = new Menu();
	appendLinkedTaskEditorMenuItems(emptyLineMenu, {
		app,
		file: new TFile('1-输入/源笔记.md'),
		editor: makeEditor({
			lines: ['## 标题', '', '段落'],
			cursorLine: 1,
			selection: '   ',
		}),
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: () => {},
			onRunNoteLink: () => {},
		},
	});
	assert.equal(emptyLineMenu.items.length, 0);
});

test('构建阶段只读：不触发任何写盘或编辑器修改', () => {
	const { app, calls } = makeApp(headingCache);
	const editor = makeEditor({
		lines: ['## 标题', '', '段落'],
		cursorLine: 0,
		selection: '选中文本',
	});
	const file = new TFile('1-输入/源笔记.md');
	const menu = new Menu();
	appendLinkedTaskEditorMenuItems(menu, {
		app,
		file,
		editor,
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: () => {},
			onRunNoteLink: () => {},
		},
	});
	const noSelectionMenu = new Menu();
	appendLinkedTaskEditorMenuItems(noSelectionMenu, {
		app,
		file,
		editor: makeEditor({
			lines: ['## 标题', '', '段落'],
			cursorLine: 2,
			selection: '',
		}),
		tasksRootPath: '3-任务',
		handlers: {
			onRunSelection: () => {},
			onRunNoteLink: () => {},
		},
	});
	assert.equal(menu.items.length, 2);
	assert.equal(noSelectionMenu.items.length, 2);
	assert.equal(calls.processFrontMatter.length, 0);
	assert.equal(calls.vaultProcess.length, 0);
	assert.equal(editor.state.replaceCalls.length, 0);
});
