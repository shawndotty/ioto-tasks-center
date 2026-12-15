import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// task-entry-template-commands 顶层 import { Notice, Platform, TFile } from 'obsidian'，故配桩。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const {
	dispatchEntryTemplateCommands,
} = await jiti.import('../src/views/ioto-task/task-entry-template-commands.ts');
const { saveInlineEdits } = await jiti.import(
	'../src/views/ioto-task/task-view-external-writeback.ts',
);
const { resolveEditingKind } = await jiti.import(
	'../src/views/ioto-task/task-view-editing-state.ts',
);

const noticeInstances = (globalThis.__iotoNoticeInstances ??= []);

const token = (kind, value) => ({
	kind,
	value,
	raw: `{{${kind}:${value}}}`,
});

/**
 * 可控假视图：`events` 记录落盘与命令执行的相对顺序；同时挂上
 * `flushInlineEdits` / `commitEdit`，用于断言派发链路不会触发它们。
 */
function makeView(options = {}) {
	const events = [];
	const registry = options.registry ?? {
		commands: {
			'cmd.a': { id: 'cmd.a' },
			'cmd.b': { id: 'cmd.b' },
		},
		executeCommandById(commandId) {
			events.push(`exec:${commandId}`);
			if (options.execError) {
				throw options.execError;
			}
			return options.execResult ?? true;
		},
	};
	const view = {
		editingLine: 2,
		editingHandle: { marker: 'handle' },
		continuationLine: null,
		sectionEditLine: null,
		sectionTitleEditLine: null,
		app: {
			vault: { configDir: '' },
			commands: registry,
			hotkeyManager: options.hotkeyManager,
		},
		async autosaveEdit() {
			events.push('save');
			if (options.saveError) {
				throw options.saveError;
			}
		},
		async flushInlineEdits() {
			events.push('flush');
		},
		async commitEdit() {
			events.push('commit');
		},
	};
	return { view, events };
}

function restoreConsoleError() {
	const original = console.error;
	console.error = () => {};
	return () => {
		console.error = original;
	};
}

test('dispatchEntryTemplateCommands：命令就绪 → 先 saveInlineEdits 再派发，编辑态不变', async () => {
	const { view, events } = makeView();
	const kindBefore = resolveEditingKind(view);
	const { editingLine, editingHandle } = view;

	await dispatchEntryTemplateCommands(view, '模板甲', [token('command', 'cmd.a')]);

	assert.deepEqual(events, ['save', 'exec:cmd.a']);
	assert.equal(view.editingLine, editingLine);
	assert.equal(view.editingHandle, editingHandle);
	assert.equal(resolveEditingKind(view), kindBefore);
});

test('dispatchEntryTemplateCommands：多个占位符按顺序派发，每条命令前各落盘一次', async () => {
	const { view, events } = makeView();

	await dispatchEntryTemplateCommands(view, '模板甲', [
		token('command', 'cmd.a'),
		token('command', 'cmd.b'),
	]);

	assert.deepEqual(events, ['save', 'exec:cmd.a', 'save', 'exec:cmd.b']);
});

test('dispatchEntryTemplateCommands：tokens 为空 → 不落盘、不派发', async () => {
	const { view, events } = makeView();

	await dispatchEntryTemplateCommands(view, '模板甲', []);

	assert.deepEqual(events, []);
});

test('dispatchEntryTemplateCommands：autosaveEdit 抛错被吞掉，命令仍派发', async () => {
	const restore = restoreConsoleError();
	const { view, events } = makeView({ saveError: new Error('write failed') });
	try {
		await dispatchEntryTemplateCommands(view, '模板甲', [
			token('command', 'cmd.a'),
		]);
	} finally {
		restore();
	}

	assert.deepEqual(events, ['save', 'exec:cmd.a']);
});

test('dispatchEntryTemplateCommands：hotkey 命中 → 反查后派发目标命令', async () => {
	const { view, events } = makeView({
		hotkeyManager: {
			customKeys: {
				'cmd.a': [{ modifiers: ['Alt'], key: '1' }],
			},
		},
	});

	await dispatchEntryTemplateCommands(view, '模板甲', [
		token('hotkey', 'Alt+1'),
	]);

	assert.deepEqual(events, ['save', 'exec:cmd.a']);
});

test('dispatchEntryTemplateCommands：hotkey 无绑定 → 不落盘、不派发、发 Notice，编辑态不变', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeView();
	const kindBefore = resolveEditingKind(view);

	await dispatchEntryTemplateCommands(view, '模板甲', [
		token('hotkey', 'Alt+9'),
	]);

	assert.deepEqual(events, []);
	assert.equal(resolveEditingKind(view), kindBefore);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{hotkey:Alt\+9\}\}/);
});

test('dispatchEntryTemplateCommands：hotkey 歧义 → 不落盘、不派发、发 Notice', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeView({
		hotkeyManager: {
			customKeys: {
				'cmd.a': [{ modifiers: ['Alt'], key: '1' }],
				'cmd.b': [{ modifiers: ['Alt'], key: '1' }],
			},
		},
	});

	await dispatchEntryTemplateCommands(view, '模板甲', [
		token('hotkey', 'Alt+1'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{hotkey:Alt\+1\}\}/);
});

test('dispatchEntryTemplateCommands：命令未就绪 → 不落盘、不派发、发 Notice', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeView({
		registry: {
			commands: {},
			executeCommandById() {
				events.push('exec');
				return true;
			},
		},
	});
	const originalNow = Date.now;
	const originalSetTimeout = window.setTimeout;
	let fakeNow = originalNow();
	Date.now = () => {
		fakeNow += 5000;
		return fakeNow;
	};
	window.setTimeout = (fn) => {
		fn();
		return 0;
	};
	try {
		await dispatchEntryTemplateCommands(view, '模板甲', [
			token('command', 'cmd.missing'),
		]);
	} finally {
		Date.now = originalNow;
		window.setTimeout = originalSetTimeout;
	}

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{command:cmd\.missing\}\}/);
});

test('dispatchEntryTemplateCommands：executeCommandById 返回 false → 发 Notice，编辑态不变', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeView({ execResult: false });
	const kindBefore = resolveEditingKind(view);

	await dispatchEntryTemplateCommands(view, '模板甲', [
		token('command', 'cmd.a'),
	]);

	assert.deepEqual(events, ['save', 'exec:cmd.a']);
	assert.equal(noticeInstances.length, 1);
	assert.equal(resolveEditingKind(view), kindBefore);
});

test('dispatchEntryTemplateCommands：executeCommandById 抛错 → 发 Notice，编辑态不变', async () => {
	noticeInstances.length = 0;
	const restore = restoreConsoleError();
	const { view, events } = makeView({ execError: new Error('boom') });
	const kindBefore = resolveEditingKind(view);
	try {
		await dispatchEntryTemplateCommands(view, '模板甲', [
			token('command', 'cmd.a'),
		]);
	} finally {
		restore();
	}

	assert.deepEqual(events, ['save', 'exec:cmd.a']);
	assert.equal(noticeInstances.length, 1);
	assert.equal(resolveEditingKind(view), kindBefore);
});

test('saveInlineEdits：只调用 autosaveEdit，不触发 flushInlineEdits / commitEdit', async () => {
	const { view, events } = makeView();

	await saveInlineEdits(view);

	assert.deepEqual(events, ['save']);
});
