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

/* ------------------------- 动作占位符动作链 ------------------------- */

function makeActionView(options = {}) {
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
		editingLine: options.editingLine === undefined ? 2 : options.editingLine,
		editingHandle: null,
		continuationLine: options.continuationLine ?? null,
		sectionEditLine: options.sectionEditLine ?? null,
		sectionTitleEditLine: null,
		continuationHandle: options.continuationHandle ?? null,
		sectionEditHandle: options.sectionEditHandle ?? null,
		app: {
			vault: { configDir: '' },
			commands: registry,
			hotkeyManager: options.hotkeyManager,
		},
		async autosaveEdit() {
			events.push('save');
		},
		async flushInlineEdits() {
			events.push('flush');
		},
		async commitEdit() {
			events.push('commit');
		},
	};
	const makeHandle = (name, behavior = {}) => ({
		name,
		containsElement() {
			return false;
		},
		insertText(text) {
			if (behavior.insertError) {
				throw behavior.insertError;
			}
			events.push(`insert:${name}:${text}`);
		},
		async pressKey(spec) {
			if (behavior.pressError) {
				throw behavior.pressError;
			}
			const label = `press:${name}:${spec.key}${spec.shift ? '+shift' : ''}${spec.mod ? '+mod' : ''}`;
			events.push(label);
			if (typeof behavior.onPress === 'function') {
				await behavior.onPress(view, spec);
			}
			return behavior.pressResult ?? true;
		},
	});
	const handle = options.handle ?? makeHandle('h1', options.handleBehavior ?? {});
	view.editingHandle = view.editingLine === null ? null : handle;
	return { view, events, handle, makeHandle };
}

function withSyncTimeouts(run, events = null) {
	const original = window.setTimeout;
	const waits = [];
	window.setTimeout = (fn, ms) => {
		waits.push(ms);
		if (events) {
			events.push(`wait:${ms}`);
		}
		fn();
		return 0;
	};
	return Promise.resolve()
		.then(() => run(waits))
		.finally(() => {
			window.setTimeout = original;
		});
}

test('动作链：input 按顺序调用活内嵌 handle.insertText', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView();

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('input', '第一段'),
		token('input', '第二段'),
	]);

	assert.deepEqual(events, ['insert:h1:第一段', 'insert:h1:第二段']);
	assert.equal(noticeInstances.length, 0);
});

test('动作链：input 空值 → Notice 并停止后续动作', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView();

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('input', ''),
		token('input', '不会执行'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /模板动作/);
	assert.match(noticeInstances[0].message, /\{\{input:\}\}/);
});

test('动作链：key 解析后调用 pressKey，Enter 重建 handle 后下一步命中新 handle', async () => {
	noticeInstances.length = 0;
	const { view, events, handle, makeHandle } = makeActionView();
	const nextHandle = makeHandle('h2');
	handle.pressKey = async (spec) => {
		events.push(`press:h1:${spec.key}`);
		await handle.onPress?.(view, spec);
		view.editingHandle = nextHandle;
		return true;
	};
	view.editingHandle = handle;

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('key', 'Enter'),
		token('input', '后续任务'),
	]);

	assert.deepEqual(events, ['press:h1:Enter', 'insert:h2:后续任务']);
	assert.equal(view.editingHandle, nextHandle);
	assert.equal(noticeInstances.length, 0);
});

test('动作链：Shift+Enter / Mod+Enter 修饰键传入 pressKey spec', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView();

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('key', 'Shift+Enter'),
		token('key', 'Mod+Enter'),
	]);

	assert.deepEqual(events, ['press:h1:Enter+shift', 'press:h1:Enter+mod']);
});

test('动作链：key 非法 → Notice 并停止后续动作', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView();

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('key', 'Alt+1'),
		token('input', '不会执行'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{key:Alt\+1\}\}/);
});

test('动作链：wait 在下一步之前完成，顺序为 input → wait → key → input', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView();

	await withSyncTimeouts(async (waits) => {
		await dispatchEntryTemplateCommands(view, '模板动作', [
			token('input', 'A'),
			token('wait', '300'),
			token('key', 'Enter'),
			token('input', 'B'),
		]);
		assert.deepEqual(waits, [300]);
	}, events);

	assert.deepEqual(events, [
		'insert:h1:A',
		'wait:300',
		'press:h1:Enter',
		'insert:h1:B',
	]);
});

test('动作链：非法 wait → Notice 并停止后续动作', async () => {
	for (const value of ['abc', '0', '-5', '1.5']) {
		noticeInstances.length = 0;
		const { view: v, events: ev } = makeActionView();
		await dispatchEntryTemplateCommands(v, '模板动作', [
			token('wait', value),
			token('input', '不会执行'),
		]);
		assert.deepEqual(ev, []);
		assert.equal(noticeInstances.length, 1);
		assert.match(noticeInstances[0].message, /\{\{wait:/);
	}
});

test('动作链：wait 单步超过 10000 按 10000 生效', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView();

	await withSyncTimeouts(async (waits) => {
		await dispatchEntryTemplateCommands(view, '模板动作', [
			token('wait', '20000'),
			token('input', '继续'),
		]);
		assert.deepEqual(waits, [10000]);
	}, events);

	assert.deepEqual(events, ['wait:10000', 'insert:h1:继续']);
});

test('动作链：累计等待超过 30000 → Notice 并停止后续动作', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView();

	await withSyncTimeouts(async (waits) => {
		await dispatchEntryTemplateCommands(view, '模板动作', [
			token('wait', '10000'),
			token('wait', '10000'),
			token('wait', '10000'),
			token('wait', '1'),
			token('input', '不会执行'),
		]);
		assert.deepEqual(waits, [10000, 10000, 10000]);
	}, events);

	assert.deepEqual(events, ['wait:10000', 'wait:10000', 'wait:10000']);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{wait:1\}\}/);
});

test('动作链：无焦点且无活内嵌编辑器 → 目标缺失 Notice 并停止', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView({ editingLine: null });

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('input', '不会执行'),
	]);

	assert.deepEqual(events, []);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{input:不会执行\}\}/);
});

test('动作链：pressKey 返回 false → Notice 并停止，编辑态不被破坏', async () => {
	noticeInstances.length = 0;
	const { view, events, handle } = makeActionView({
		handleBehavior: { pressResult: false },
	});
	const kindBefore = resolveEditingKind(view);

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('key', 'Tab'),
		token('input', '不会执行'),
	]);

	assert.deepEqual(events, ['press:h1:Tab']);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{key:Tab\}\}/);
	assert.equal(resolveEditingKind(view), kindBefore);
	assert.equal(view.editingHandle, handle);
});

test('动作链：pressKey / insertText 抛错 → 内部消化并 Notice + 停止', async () => {
	const restore = restoreConsoleError();
	try {
		noticeInstances.length = 0;
		const first = makeActionView({
			handleBehavior: { pressError: new Error('press boom') },
		});
		await dispatchEntryTemplateCommands(first.view, '模板动作', [
			token('key', 'Enter'),
			token('input', '不会执行'),
		]);
		assert.equal(noticeInstances.length, 1);
		assert.match(noticeInstances[0].message, /\{\{key:Enter\}\}/);
		assert.equal(first.events.length, 0);

		noticeInstances.length = 0;
		const second = makeActionView({
			handleBehavior: { insertError: new Error('insert boom') },
		});
		await dispatchEntryTemplateCommands(second.view, '模板动作', [
			token('input', '失败'),
			token('input', '不会执行'),
		]);
		assert.equal(noticeInstances.length, 1);
		assert.match(noticeInstances[0].message, /\{\{input:失败\}\}/);
		assert.equal(second.events.length, 0);
	} finally {
		restore();
	}
});

test('动作链：command → wait → input → key → input 顺序与落盘顺序', async () => {
	noticeInstances.length = 0;
	const { view, events, handle, makeHandle } = makeActionView();
	const nextHandle = makeHandle('h2');
	const originalPress = handle.pressKey.bind(handle);
	handle.pressKey = async (spec) => {
		const ok = await originalPress(spec);
		view.editingHandle = nextHandle;
		return ok;
	};

	await withSyncTimeouts(async (waits) => {
		await dispatchEntryTemplateCommands(view, '模板动作', [
			token('command', 'cmd.a'),
			token('wait', '100'),
			token('input', 'X'),
			token('key', 'Enter'),
			token('input', 'Y'),
		]);
		assert.deepEqual(waits, [100]);
	}, events);

	assert.deepEqual(events, [
		'save',
		'exec:cmd.a',
		'wait:100',
		'insert:h1:X',
		'press:h1:Enter',
		'insert:h2:Y',
	]);
});

test('动作链：command 失败仍 Notice 并继续后续动作 token（既有口径）', async () => {
	noticeInstances.length = 0;
	const { view, events } = makeActionView({ execResult: false });

	await dispatchEntryTemplateCommands(view, '模板动作', [
		token('command', 'cmd.a'),
		token('input', '继续执行'),
	]);

	assert.deepEqual(events, ['save', 'exec:cmd.a', 'insert:h1:继续执行']);
	assert.equal(noticeInstances.length, 1);
	assert.match(noticeInstances[0].message, /\{\{command:cmd\.a\}\}/);
});
