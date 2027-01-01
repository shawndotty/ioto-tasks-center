import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createJiti } from 'jiti';

// 剪贴板读取适配 / 编排 / 门控单测（[[Plan-20261218-092854]] §六）。
// 语言要在 import 之前定好：`t()` 现读 window.localStorage 的 language。
globalThis.window = globalThis;
globalThis.localStorage = {
	getItem: (key) => (key === 'language' ? 'en' : null),
};

const jiti = createJiti(import.meta.url, {
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const { TFile } = await jiti.import('./stubs/obsidian.mjs');
const {
	createTaskFromClipboard,
	insertEntryTemplateFromClipboard,
} = await jiti.import('../src/views/ioto-task/task-view-clipboard.ts');
const { readClipboardText } = await jiti.import(
	'../src/views/ioto-task/clipboard-read.ts',
);
const { EntryTemplateSelectModal, EntryTemplateVariablesModal } =
	await jiti.import('../src/ui/entryTemplateModals.ts');

const noticeInstances = (globalThis.__iotoNoticeInstances ??= []);

const selectModalCalls = [];
const variablesModalCalls = [];
let selectModalHandler = () => null;
let variablesModalHandler = () => null;

EntryTemplateSelectModal.prototype.openAndGetValue = function () {
	selectModalCalls.push({ templates: this.filteredTemplates });
	return Promise.resolve(selectModalHandler(this));
};
EntryTemplateVariablesModal.prototype.openAndGetValue = function () {
	variablesModalCalls.push({ variables: this.variables });
	return Promise.resolve(variablesModalHandler(this));
};

function resetTestState() {
	noticeInstances.length = 0;
	selectModalCalls.length = 0;
	variablesModalCalls.length = 0;
	selectModalHandler = () => null;
	variablesModalHandler = () => null;
}

function noticeMessages() {
	return noticeInstances.map((notice) => notice.message);
}

const DEFAULT_CONTENT = [
	'---',
	'Project: ["项目甲"]',
	'Subject: ["主题乙"]',
	'---',
	'# 任务',
	'',
	'- [ ] 已有任务',
].join('\n');

function makeView(options = {}) {
	let content = options.content ?? DEFAULT_CONTENT;
	const events = [];
	const beginEditCalls = [];
	const file = new TFile('3-任务/项目/任务-甲.md');
	const view = {
		file: options.file === undefined ? file : options.file,
		supportsInlineEdit: () => options.canEdit ?? true,
		app: {
			vault: {
				async process(_file, fn) {
					events.push('write');
					content = fn(content);
					return content;
				},
			},
			commands: {
				commands: { 'cmd.a': { id: 'cmd.a' } },
				executeCommandById(commandId) {
					events.push(`exec:${commandId}`);
					return true;
				},
			},
			hotkeyManager: { customKeys: {} },
		},
		data: content,
		lastLoadedText: content,
		selectedLine: options.selectedLine ?? null,
		editingLine: options.editingLine ?? null,
		continuationLine: null,
		sectionEditLine: null,
		sectionTitleEditLine: null,
		zoomLine: null,
		sectionZoomLine: null,
		entryTemplateProvider: () =>
			options.config ?? { enabled: false, templates: [] },
		async exitSectionZoom() {
			events.push('exitSectionZoom');
		},
		async exitZoom() {
			events.push('exitZoom');
		},
		async commitEdit() {
			events.push('commitEdit');
		},
		destroyActiveEditor() {},
		destroyContinuationEditor() {},
		applyOutcome(outcome) {
			if (outcome.status === 'ok') {
				view.data = outcome.content;
				view.lastLoadedText = outcome.content;
			}
		},
		async reloadFromVault() {},
		renderNote(data) {
			view.data = data;
		},
		async beginEdit(line, caretOffset) {
			beginEditCalls.push({ line, caretOffset });
			view.editingLine = line;
		},
		refreshDeleteButtonVisibility() {},
		async autosaveEdit() {
			events.push('autosave');
		},
	};
	return {
		view,
		events,
		beginEditCalls,
		getContent: () => content,
	};
}

function templateConfig(templates, enabled = true) {
	return { enabled, templates };
}

/* ------------------------------------------------------------------ *
 * 门控：不可写 / 无文件时不读剪贴板、不提示、不写盘
 * ------------------------------------------------------------------ */

test('门控：file === null 或只读时两个操作直接返回，不读剪贴板', async () => {
	for (const overrides of [{ file: null }, { canEdit: false }]) {
		resetTestState();
		const { view, events } = makeView(overrides);
		let reads = 0;
		const readClipboard = async () => {
			reads += 1;
			return { status: 'ok', text: '文本' };
		};
		await createTaskFromClipboard(view, { readClipboard });
		await insertEntryTemplateFromClipboard(view, { readClipboard });
		assert.equal(reads, 0);
		assert.equal(noticeInstances.length, 0);
		assert.deepEqual(events, []);
	}
});

/* ------------------------------------------------------------------ *
 * 读取状态
 * ------------------------------------------------------------------ */

test('读取状态：unavailable → unavailable Notice 且不写盘', async () => {
	resetTestState();
	const { view, events } = makeView();
	await createTaskFromClipboard(view, {
		readClipboard: async () => ({ status: 'unavailable' }),
	});
	assert.deepEqual(noticeMessages(), ['Could not read the clipboard.']);
	assert.deepEqual(events, []);
});

test('读取状态：empty → empty Notice 且不写盘', async () => {
	resetTestState();
	const { view, events } = makeView();
	await createTaskFromClipboard(view, {
		readClipboard: async () => ({ status: 'empty' }),
	});
	assert.deepEqual(noticeMessages(), [
		'No usable text in the clipboard.',
	]);
	assert.deepEqual(events, []);
});

test('读取状态：ok 但规范化后为空同样提示 empty', async () => {
	resetTestState();
	const { view, events } = makeView();
	await createTaskFromClipboard(view, {
		readClipboard: async () => ({ status: 'ok', text: '  \n\t  ' }),
	});
	assert.deepEqual(noticeMessages(), [
		'No usable text in the clipboard.',
	]);
	assert.deepEqual(events, []);
});

/* ------------------------------------------------------------------ *
 * 创建任务
 * ------------------------------------------------------------------ */

test('创建任务：ok 文本规范化后插入一条顶层任务并进入内联编辑', async () => {
	resetTestState();
	const { view, events, beginEditCalls, getContent } = makeView();
	await createTaskFromClipboard(view, {
		readClipboard: async () => ({
			status: 'ok',
			text: '  第一行\n第二行  ',
		}),
	});
	assert.equal(events.filter((event) => event === 'write').length, 1);
	assert.equal(noticeInstances.length, 0);
	assert.equal(beginEditCalls.length, 1);
	assert.equal(beginEditCalls[0].line, 7);
	assert.equal(beginEditCalls[0].caretOffset, null);
	assert.match(getContent(), /- \[ \] 已有任务\n- \[ \] 第一行 第二行$/);
});

/* ------------------------------------------------------------------ *
 * 条目模板
 * ------------------------------------------------------------------ */

test('条目模板：未启用 / 无模板 → notConfigured Notice', async () => {
	resetTestState();
	for (const config of [
		templateConfig([], false),
		templateConfig([], true),
	]) {
		const { view, events } = makeView({ config });
		await insertEntryTemplateFromClipboard(view, {
			readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
		});
		assert.deepEqual(noticeMessages(), [
			'Entry templates are disabled or not configured. Configure them in settings first.',
		]);
		assert.equal(events.includes('write'), false);
		resetTestState();
	}
});

test('条目模板：0 提示变量 / 项目不匹配 → noEntryTemplate Notice', async () => {
	resetTestState();
	for (const template of [
		{
			id: 'no-var',
			name: '无变量',
			content: '- [ ] 纯任务',
			projects: [],
		},
		{
			id: 'other-project',
			name: '其他项目',
			content: '- [ ] 任务 {{title}}',
			projects: ['项目乙'],
		},
	]) {
		const { view, events } = makeView({
			config: templateConfig([template]),
		});
		await insertEntryTemplateFromClipboard(view, {
			readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
		});
		assert.deepEqual(noticeMessages(), [
			'No entry template is available for the current project (templates need at least one prompt variable).',
		]);
		assert.equal(events.includes('write'), false);
		resetTestState();
	}
});

test('条目模板：1 候选 1 提示变量 → 自动注入剪贴板文本，不弹变量弹窗', async () => {
	resetTestState();
	const { view, events, beginEditCalls, getContent } = makeView({
		config: templateConfig([
			{
				id: 'one',
				name: '单变量',
				content: '- [ ] 新条目 {{title:默认}}',
				projects: [],
			},
		]),
	});
	await insertEntryTemplateFromClipboard(view, {
		readClipboard: async () => ({ status: 'ok', text: '  剪贴板\n内容  ' }),
	});
	assert.equal(selectModalCalls.length, 0);
	assert.equal(variablesModalCalls.length, 0);
	assert.equal(events.filter((event) => event === 'write').length, 1);
	assert.equal(beginEditCalls.length, 1);
	assert.match(getContent(), /- \[ \] 新条目 剪贴板 内容$/);
});

test('条目模板：多提示变量 → 弹变量弹窗取值渲染；取消则不变更', async () => {
	resetTestState();
	const config = templateConfig([
		{
			id: 'two',
			name: '双变量',
			content: '- [ ] {{a}} / {{b}} {{cursor}}',
			projects: [],
		},
	]);

	variablesModalHandler = () => ({ a: '甲', b: '乙' });
	const accepted = makeView({ config });
	await insertEntryTemplateFromClipboard(accepted.view, {
		readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
	});
	assert.equal(variablesModalCalls.length, 1);
	assert.deepEqual(
		variablesModalCalls[0].variables.map((variable) => variable.name),
		['a', 'b'],
	);
	assert.equal(accepted.beginEditCalls.length, 1);
	assert.equal(accepted.beginEditCalls[0].caretOffset, 5);
	assert.match(accepted.getContent(), /- \[ \] 甲 \/ 乙$/);
	assert.equal(accepted.getContent().includes('剪贴板文本'), false);

	resetTestState();
	variablesModalHandler = () => null;
	const canceled = makeView({ config });
	await insertEntryTemplateFromClipboard(canceled.view, {
		readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
	});
	assert.equal(variablesModalCalls.length, 1);
	assert.equal(canceled.events.includes('write'), false);
	assert.equal(canceled.beginEditCalls.length, 0);
});

test('条目模板：多候选 → 弹模板选择弹窗；取消不变更，选择后继续', async () => {
	resetTestState();
	const config = templateConfig([
		{
			id: 'tpl-a',
			name: '模板A',
			content: '- [ ] A {{x}}',
			projects: [],
		},
		{
			id: 'tpl-b',
			name: '模板B',
			content: '- [ ] B {{y}}',
			projects: [],
		},
	]);

	selectModalHandler = () => null;
	const canceled = makeView({ config });
	await insertEntryTemplateFromClipboard(canceled.view, {
		readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
	});
	assert.equal(selectModalCalls.length, 1);
	assert.deepEqual(
		selectModalCalls[0].templates.map((template) => template.name),
		['模板A', '模板B'],
	);
	assert.equal(canceled.events.includes('write'), false);

	resetTestState();
	let chosen = null;
	selectModalHandler = (modal) => {
		chosen = modal.filteredTemplates[1];
		return chosen;
	};
	const accepted = makeView({ config });
	await insertEntryTemplateFromClipboard(accepted.view, {
		readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
	});
	assert.equal(variablesModalCalls.length, 0);
	assert.match(accepted.getContent(), /- \[ \] B 剪贴板文本$/);
});

test('无锚点：selectedLine / editingLine 均非 null 时仍追加在末条任务之后', async () => {
	resetTestState();
	const content = [
		'---',
		'Project: ["项目甲"]',
		'---',
		'# 任务',
		'',
		'- [ ] 第一条',
		'- [ ] 第二条',
	].join('\n');
	const { view, getContent } = makeView({
		content,
		selectedLine: 5,
		editingLine: 5,
		config: templateConfig([
			{
				id: 'one',
				name: '单变量',
				content: '- [ ] 新条目 {{title}}',
				projects: [],
			},
		]),
	});
	await insertEntryTemplateFromClipboard(view, {
		readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
	});
	const lines = getContent().split('\n');
	assert.equal(lines[5], '- [ ] 第一条');
	assert.equal(lines[6], '- [ ] 第二条');
	assert.equal(lines[7], '- [ ] 新条目 剪贴板文本');
});

test('动作派发：插入成功后派发模板动作；inserted === false 不派发', async () => {
	resetTestState();
	const { view, events, getContent } = makeView({
		config: templateConfig([
			{
				id: 'with-cmd',
				name: '带命令',
				content: '- [ ] 新条目 {{title}}\n{{command:cmd.a}}',
				projects: [],
			},
		]),
	});
	await insertEntryTemplateFromClipboard(view, {
		readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
	});
	assert.deepEqual(events, [
		'commitEdit',
		'commitEdit',
		'write',
		'autosave',
		'exec:cmd.a',
	]);
	assert.match(getContent(), /- \[ \] 新条目 剪贴板文本$/);
	assert.equal(getContent().includes('{{command'), false);

	resetTestState();
	const noTaskLine = makeView({
		config: templateConfig([
			{
				id: 'no-task',
				name: '无任务行',
				content: '{{title}}\n{{command:cmd.a}}',
				projects: [],
			},
		]),
	});
	await insertEntryTemplateFromClipboard(noTaskLine.view, {
		readClipboard: async () => ({ status: 'ok', text: '剪贴板文本' }),
	});
	assert.equal(noTaskLine.events.includes('write'), false);
	assert.equal(noTaskLine.events.includes('exec:cmd.a'), false);
});

/* ------------------------------------------------------------------ *
 * 剪贴板读取适配（无 Electron 环境下回落到 navigator）
 * ------------------------------------------------------------------ */

async function withClipboardGlobals(globals, run) {
	const originalNavigator = Object.getOwnPropertyDescriptor(
		globalThis,
		'navigator',
	);
	const originalActiveWindow = Object.getOwnPropertyDescriptor(
		globalThis,
		'activeWindow',
	);
	try {
		if ('navigator' in globals) {
			Object.defineProperty(globalThis, 'navigator', {
				value: globals.navigator,
				configurable: true,
				writable: true,
			});
		}
		if ('activeWindow' in globals) {
			Object.defineProperty(globalThis, 'activeWindow', {
				value: globals.activeWindow,
				configurable: true,
				writable: true,
			});
		}
		return await run();
	} finally {
		if (originalNavigator) {
			Object.defineProperty(globalThis, 'navigator', originalNavigator);
		} else {
			delete globalThis.navigator;
		}
		if (originalActiveWindow) {
			Object.defineProperty(
				globalThis,
				'activeWindow',
				originalActiveWindow,
			);
		} else {
			delete globalThis.activeWindow;
		}
	}
}

test('readClipboardText：activeWindow.navigator.clipboard.readText 返回文本', async () => {
	const result = await withClipboardGlobals(
		{
			activeWindow: {
				navigator: {
					clipboard: {
						readText: async () => '  窗口文本  ',
					},
				},
			},
			navigator: { clipboard: undefined },
		},
		() => readClipboardText(),
	);
	assert.deepEqual(result, { status: 'ok', text: '  窗口文本  ' });
});

test('readClipboardText：空串 / 纯空白归类 empty', async () => {
	for (const text of ['', '   \n']) {
		const result = await withClipboardGlobals(
			{
				activeWindow: {
					navigator: { clipboard: { readText: async () => text } },
				},
				navigator: { clipboard: undefined },
			},
			() => readClipboardText(),
		);
		assert.deepEqual(result, { status: 'empty' });
	}
});

test('readClipboardText：activeWindow 读取被拒绝 → 回落全局 navigator', async () => {
	const result = await withClipboardGlobals(
		{
			activeWindow: {
				navigator: {
					clipboard: {
						readText: async () => {
							throw new Error('denied');
						},
					},
				},
			},
			navigator: {
				clipboard: { readText: async () => '全局文本' },
			},
		},
		() => readClipboardText(),
	);
	assert.deepEqual(result, { status: 'ok', text: '全局文本' });
});

test('readClipboardText：API 缺失 / 全部拒绝 → unavailable 且不抛出', async () => {
	const missing = await withClipboardGlobals(
		{ activeWindow: undefined, navigator: { clipboard: undefined } },
		() => readClipboardText(),
	);
	assert.deepEqual(missing, { status: 'unavailable' });

	const rejected = await withClipboardGlobals(
		{
			activeWindow: {
				navigator: {
					clipboard: {
						readText: async () => {
							throw new Error('denied');
						},
					},
				},
			},
			navigator: {
				clipboard: {
					readText: async () => {
						throw new Error('denied');
					},
				},
			},
		},
		() => readClipboardText(),
	);
	assert.deepEqual(rejected, { status: 'unavailable' });
});

/* ------------------------------------------------------------------ *
 * 命令门控（源码断言：任意视图可用 + 双路径分派，命令注册块不读剪贴板）
 * ------------------------------------------------------------------ */

function extractCommandBlock(source, id) {
	const start = source.indexOf(`id: '${id}'`);
	assert.ok(start >= 0, `command ${id} should be registered`);
	const end = source.indexOf('this.addCommand(', start);
	return source.slice(start, end > 0 ? end : undefined);
}

function extractMethodBlock(source, signature) {
	const start = source.indexOf(signature);
	assert.ok(start >= 0, `${signature} should exist`);
	const rest = source.slice(start + signature.length);
	const end = rest.search(/\n\t(?:private |public |protected |async )/);
	return source.slice(start, end > 0 ? start + signature.length + end : undefined);
}

test('命令门控：两条命令改全局 callback，不在注册块读取剪贴板或做视图门控', () => {
	const mainSource = readFileSync(
		new URL('../src/main.ts', import.meta.url),
		'utf8',
	);
	const createBlock = extractCommandBlock(
		mainSource,
		'itc-create-task-from-clipboard',
	);
	assert.match(createBlock, /callback:/);
	assert.doesNotMatch(createBlock, /checkCallback/);
	assert.match(
		createBlock,
		/this\.runClipboardCommand\('itc-create-task-from-clipboard'\)/,
	);
	assert.doesNotMatch(createBlock, /getActiveViewOfType/);
	assert.doesNotMatch(createBlock, /view\.canAddTask\(\)/);
	assert.doesNotMatch(createBlock, /readClipboard/i);
	assert.doesNotMatch(createBlock, /runClipboardExternalAction/);

	const insertBlock = extractCommandBlock(
		mainSource,
		'itc-insert-entry-template-from-clipboard',
	);
	assert.match(insertBlock, /callback:/);
	assert.doesNotMatch(insertBlock, /checkCallback/);
	assert.match(
		insertBlock,
		/this\.runClipboardCommand\(\s*'itc-insert-entry-template-from-clipboard',?\s*\)/,
	);
	assert.doesNotMatch(insertBlock, /getActiveViewOfType/);
	assert.doesNotMatch(insertBlock, /view\.canInsertEntryTemplate\(\)/);
	assert.doesNotMatch(insertBlock, /readClipboard/i);
	assert.doesNotMatch(insertBlock, /runClipboardExternalAction/);
});

test('双路径分派：runClipboardCommand 保留视图分支并对外部路径注入读取器', () => {
	const mainSource = readFileSync(
		new URL('../src/main.ts', import.meta.url),
		'utf8',
	);
	const commandBlock = extractMethodBlock(
		mainSource,
		'private runClipboardCommand(',
	);
	assert.match(commandBlock, /view\.canAddTask\(\)/);
	assert.match(commandBlock, /view\.createTaskFromClipboard\(\)/);
	assert.match(commandBlock, /view\.canInsertEntryTemplate\(\)/);
	assert.match(commandBlock, /view\.insertEntryTemplateFromClipboard\(\)/);
	assert.match(commandBlock, /runClipboardExternalAction/);
	assert.match(commandBlock, /readClipboard:\s*readClipboardText/);
	assert.match(commandBlock, /popoutWorkspaces/);

	const probeBlock = extractMethodBlock(
		mainSource,
		'private findActiveTaskView(',
	);
	assert.match(probeBlock, /getActiveViewOfType\(IOTOTaskView\)/);
	assert.match(probeBlock, /popoutWorkspaces/);
	assert.match(probeBlock, /instanceof IOTOTaskView/);
});
